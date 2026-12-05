// Package httpapi assembles the HTTP API of the server.
package httpapi

import (
	"context"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/giulianoo0/ss/internal/config"
	"github.com/giulianoo0/ss/internal/objectstore"
	"github.com/giulianoo0/ss/internal/room"
)

type ServerOption func(*serverOptions)

type serverOptions struct {
	sourceHooks       SourceHooks
	subtitlePublisher SubtitlePublisher
	clientMediaBucket ClientMediaBucket
	clientMediaHooks  ClientMediaHooks
	torrentAccess     TorrentAccess
	workerLink        gin.HandlerFunc
	pluginSessions    *Sessions
	pluginQuota       *Quota
	positionHooks     PositionHooks
	localMedia        *objectstore.Disk
}

// WithPosition receives the viewer's playback position: what production should
// follow, and the sign that the room is still being watched.
func WithPosition(hooks PositionHooks) ServerOption {
	return func(o *serverOptions) { o.positionHooks = hooks }
}

// WithPluginFetch puts a session and an hourly budget on the plugin hop.
func WithPluginFetch(sessions *Sessions, quota *Quota) ServerOption {
	return func(o *serverOptions) {
		o.pluginSessions = sessions
		o.pluginQuota = quota
	}
}

func WithTorrents(access TorrentAccess, workerLink gin.HandlerFunc) ServerOption {
	return func(o *serverOptions) {
		o.torrentAccess = access
		o.workerLink = workerLink
	}
}

func WithSourceHooks(hooks SourceHooks) ServerOption {
	return func(o *serverOptions) { o.sourceHooks = hooks }
}

// WithSubtitlePublisher sends browser-extracted subtitles to the bucket they are
// served from; without it they are stored but never delivered.
func WithSubtitlePublisher(publisher SubtitlePublisher) ServerOption {
	return func(o *serverOptions) { o.subtitlePublisher = publisher }
}

// WithClientMedia enables the only path by which media reaches a room: the host's
// browser remuxes the source and writes segments into the bucket via presigned URLs.
// WithLocalMedia serves the objects from this server's own folder instead of a
// bucket. It is what the single-computer install uses: no second server, no
// password, no cross-origin rules.
func WithLocalMedia(disk *objectstore.Disk) ServerOption {
	return func(o *serverOptions) { o.localMedia = disk }
}

func WithClientMedia(bucket ClientMediaBucket, hooks ClientMediaHooks) ServerOption {
	return func(o *serverOptions) {
		o.clientMediaBucket = bucket
		o.clientMediaHooks = hooks
	}
}

func NewServer(cfg config.Config, store *room.Store, opts ...ServerOption) *gin.Engine {
	var options serverOptions
	for _, apply := range opts {
		apply(&options)
	}
	// Every HLS segment is a presign, a PUT and a publish: logged, they drown
	// everything else (and the diagnostic only shows the last lines). Those
	// are logged only when they fail.
	r := gin.New()
	r.Use(gin.LoggerWithConfig(gin.LoggerConfig{Skip: quietRequest}), gin.Recovery())
	if err := r.SetTrustedProxies(nil); err != nil {
		panic("configure trusted proxies: " + err.Error())
	}
	r.Use(privacyHeaders())
	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	RegisterRoomRoutes(r.Group("/api"), store, cfg)
	waiter := newPlaylistWaiter()
	RegisterMediaRoutes(r, store, waiter)
	RegisterMediaObjectRoutes(r, options.localMedia)
	options.clientMediaHooks.NotifyPlaylists = waiter.Notify
	// The room no longer pushes anything: the page polls for what it needs, so
	// there is nobody left to notify that subtitles landed.
	RegisterSubtitlesRoute(r.Group("/api"), store, cfg, options.subtitlePublisher, nil)
	RegisterSourceRoute(r.Group("/api"), store, cfg, nil, options.sourceHooks)
	RegisterPositionRoute(r.Group("/api"), store, nil, options.positionHooks)
	RegisterClientMediaRoutes(r.Group("/api"), store, cfg, options.clientMediaBucket, options.clientMediaHooks)
	RegisterTorrentRoutes(r.Group("/api"), cfg, options.torrentAccess)
	RegisterYoutubeRoutes(r.Group("/api"), cfg, options.torrentAccess)
	if options.workerLink != nil {
		r.GET("/ws/worker-link", options.workerLink)
	}
	RegisterRelayRoute(r, options.torrentAccess.Service)
	RegisterPluginFetchRoute(r.Group("/api"), NewPluginFetcher(cfg), options.pluginSessions, options.pluginQuota)
	r.Group("/api").GET("/ratings/:type/:id", NewAgeRatings(os.Getenv("TMDB_API_KEY")).handle)
	art := NewArtCache(filepath.Join(cfg.DataDir, "art"))
	r.GET("/art/:size/:file", art.handle)
	catalogs := NewCatalogCache(filepath.Join(cfg.DataDir, "catalog"), art)
	r.Group("/api").GET("/catalog/*path", catalogs.handle)
	r.Group("/api").GET("/catalog-art/*path", catalogs.banners)
	studios := NewStudios(filepath.Join(cfg.DataDir, "studios"), catalogs)
	studios.Register(r.Group("/api"))
	if cfg.DataDir != "" {
		go catalogs.Refresh(context.Background())
		go func() {
			// Depois de o servidor assentar: sao algumas centenas de fichas.
			time.Sleep(30 * time.Second)
			studios.Warm(context.Background())
		}()
	}
	NewProfilePhotos(filepath.Join(cfg.DataDir, "profile-photos")).Register(r)
	NewTVTelemetry().Register(r)
	registerFrontend(r, cfg.WebDir)
	return r
}

func privacyHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Referrer-Policy", "no-referrer")
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		if strings.HasPrefix(c.Request.URL.Path, "/assets/plugin-worker/") {
			c.Header("Content-Security-Policy", "default-src 'none'; script-src blob:")
		}
		if strings.HasPrefix(c.Request.URL.Path, "/api/") || strings.HasPrefix(c.Request.URL.Path, "/ws/") {
			c.Header("Cache-Control", "no-store")
		}
		c.Next()
	}
}

func registerFrontend(r *gin.Engine, webDir string) {
	if webDir == "" {
		return
	}
	registerHashed(r, "/assets", filepath.Join(webDir, "assets"))
	r.Static("/docs", filepath.Join(webDir, "docs"))
	// O app da TV (web/tv.html) sai num pacote proprio, compilado para o
	// navegador antigo das Smart TVs; mora em /tv/ e tem as proprias rotas.
	tvPage := filepath.Join(webDir, "tv", "tv.html")
	registerHashed(r, "/tv/assets", filepath.Join(webDir, "tv", "assets"))
	entries, _ := os.ReadDir(webDir)
	for _, entry := range entries {
		if entry.IsDir() || entry.Name() == "index.html" {
			continue
		}
		r.StaticFile("/"+entry.Name(), filepath.Join(webDir, entry.Name()))
	}
	r.NoRoute(func(c *gin.Context) {
		path := c.Request.URL.Path
		// gin hands a missing static file to NoRoute, so without /assets here a
		// stylesheet that is not on disk comes back as the page itself, and the
		// browser reports a MIME type error instead of a plain 404. That is the
		// least useful sentence it could say about a missing file.
		if c.Request.Method != http.MethodGet || strings.HasPrefix(path, "/api/") ||
			strings.HasPrefix(path, "/assets/") || strings.HasPrefix(path, "/media/") ||
			strings.HasPrefix(path, "/art/") ||
			strings.HasPrefix(path, objectstore.UploadPath+"/") ||
			strings.HasPrefix(path, "/ws/") || strings.HasPrefix(path, "/docs/") {
			c.Status(http.StatusNotFound)
			return
		}
		if path == "/tv" || strings.HasPrefix(path, "/tv/") {
			if strings.HasPrefix(path, "/tv/assets/") {
				c.Status(http.StatusNotFound)
				return
			}
			if _, err := os.Stat(tvPage); err == nil {
				c.Header("Cache-Control", "no-store")
				c.File(tvPage)
				return
			}
		}
		// The page names its assets by content hash, so it must never be the
		// stale half of the pair: a cached index.html asking for files that a
		// rebuild has since replaced is exactly how a working install starts
		// reporting broken stylesheets.
		c.Header("Cache-Control", "no-store")
		c.File(filepath.Join(webDir, "index.html"))
	})
}

// registerHashed serves the build output, whose names carry a hash of the
// content: the browser may keep those for good. Only a file that exists gets
// the header, so a 404 in the middle of a deploy is never remembered.
func registerHashed(r *gin.Engine, prefix, dir string) {
	group := r.Group(prefix, func(c *gin.Context) {
		name := filepath.Join(dir, filepath.FromSlash(path.Clean("/"+c.Param("filepath"))))
		if info, err := os.Stat(name); err == nil && info.Mode().IsRegular() {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		}
	})
	group.Static("/", dir)
}

func quietRequest(c *gin.Context) bool {
	if c.Writer.Status() >= 400 {
		return false
	}
	p := c.Request.URL.Path
	return strings.HasPrefix(p, "/media-objects/") ||
		strings.HasPrefix(p, "/art/") ||
		strings.HasSuffix(p, "/client-media/presign") ||
		strings.HasSuffix(p, "/client-media/publish") ||
		strings.HasSuffix(p, "/subtitles/fleet") ||
		strings.HasSuffix(p, "/position") ||
		p == "/healthz"
}
