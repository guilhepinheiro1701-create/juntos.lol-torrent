package httpapi

// Listas e fichas do catalogo (tmdb.elfhosted.com), guardadas neste servidor.
//
// A TV pedia cada fileira a internet: ~2 s por lista, doze listas, tres por
// vez. Guardada aqui, a lista vem pela rede de casa na hora; a copia velha e
// entregue enquanto a nova e buscada por tras. As capas das listas tambem
// sao baixadas logo (ArtCache), para chegarem prontas quando a fileira aparecer.
//
// So repassa caminhos do catalogo (lista ou ficha, filme ou serie), com o
// idioma do site, para um endereco fixo e sem seguir redirecionamentos.

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	catalogMaxBody = 4 << 20
	catalogFetch   = 20 * time.Second
	// Mais nova que isto, nem pergunta a internet.
	catalogFresh = 30 * time.Minute
	// Mais velha que isto, nao serve nem enquanto busca a nova.
	catalogStale = 7 * 24 * time.Hour
	// Listas usadas ha pouco sao renovadas sozinhas, antes de alguem pedir.
	catalogRefreshEvery = 20 * time.Minute
	catalogKeepWarm     = 3 * 24 * time.Hour
	// Capas baixadas de cada lista nova (as que a fileira mostra).
	catalogWarmPosters = 34
	catalogWarmHeroes  = 8
)

// O caminho como o site o escreve (encodeURIComponent), sem nada alem disso.
var catalogPath = regexp.MustCompile(`^/%7B%22language%22%3A%22(?:pt-BR|en-US)%22%7D/(?:catalog|meta)/(?:movie|series)/[A-Za-z0-9._~%=:-]{1,160}(?:/[A-Za-z0-9._~%=:-]{1,160})?\.json$`)

type CatalogCache struct {
	dir      string
	upstream string
	client   *http.Client
	flight   singleflight.Group
	art      *ArtCache
	now      func() time.Time

	mu   sync.Mutex
	used map[string]time.Time
}

func NewCatalogCache(dir string, art *ArtCache) *CatalogCache {
	return &CatalogCache{
		dir:      dir,
		upstream: "https://tmdb.elfhosted.com",
		client: &http.Client{
			Timeout:       catalogFetch,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		art:  art,
		now:  time.Now,
		used: map[string]time.Time{},
	}
}

func (c *CatalogCache) file(path string) string {
	sum := sha1.Sum([]byte(path))
	return filepath.Join(c.dir, hex.EncodeToString(sum[:])+".json")
}

// banners devolve as artes dos primeiros titulos de uma lista (para o banner da
// categoria na TV): poucos bytes, em vez da lista inteira.
func (c *CatalogCache) banners(ctx *gin.Context) {
	path := strings.TrimPrefix(ctx.Request.URL.EscapedPath(), "/api/catalog-art")
	if !catalogPath.MatchString(path) || !strings.Contains(path, "/catalog/") {
		ctx.Status(http.StatusNotFound)
		return
	}
	c.mu.Lock()
	c.used[path] = c.now()
	c.mu.Unlock()
	name, err := c.load(ctx.Request.Context(), path)
	if err != nil {
		ctx.Header("Cache-Control", "no-store")
		ctx.Status(http.StatusBadGateway)
		return
	}
	raw, err := os.ReadFile(name)
	if err != nil {
		ctx.Status(http.StatusInternalServerError)
		return
	}
	var payload struct {
		Metas []struct {
			Name       string `json:"name"`
			Poster     string `json:"poster"`
			Background string `json:"background"`
		} `json:"metas"`
	}
	_ = json.Unmarshal(raw, &payload)
	type art struct {
		Name       string `json:"name"`
		Poster     string `json:"poster"`
		Background string `json:"background"`
	}
	out := []art{}
	for _, meta := range payload.Metas {
		if meta.Background == "" || meta.Poster == "" {
			continue
		}
		out = append(out, art(meta))
		if len(out) == 4 {
			break
		}
	}
	ctx.Header("Cache-Control", "no-cache")
	ctx.JSON(http.StatusOK, gin.H{"art": out})
}

func (c *CatalogCache) handle(ctx *gin.Context) {
	path := strings.TrimPrefix(ctx.Request.URL.EscapedPath(), "/api/catalog")
	if !catalogPath.MatchString(path) {
		ctx.Status(http.StatusNotFound)
		return
	}
	c.mu.Lock()
	c.used[path] = c.now()
	c.mu.Unlock()

	name, err := c.load(ctx.Request.Context(), path)
	if err != nil {
		if ctx.Request.Context().Err() != nil {
			return
		}
		ctx.Header("Cache-Control", "no-store")
		if errors.Is(err, errArtMissing) {
			ctx.Status(http.StatusNotFound)
			return
		}
		slog.WarnContext(ctx.Request.Context(), "catalog fetch failed", "error", err)
		ctx.Status(http.StatusBadGateway)
		return
	}
	// Quem guarda e o app (por uma hora); aqui so a mesma resposta de novo.
	ctx.Header("Cache-Control", "no-cache")
	ctx.Header("Content-Type", "application/json; charset=utf-8")
	ctx.File(name)
}

// load devolve o arquivo com a resposta de path: o guardado, se ainda vale
// (o velho tambem, buscando o novo por tras), ou um buscado agora.
func (c *CatalogCache) load(ctx context.Context, path string) (string, error) {
	name := c.file(path)
	info, err := os.Stat(name)
	if err == nil {
		age := c.now().Sub(info.ModTime())
		if age < catalogFresh {
			return name, nil
		}
		if age < catalogStale {
			// A copia velha vai agora; a nova fica para a proxima vez.
			go func() { _, _, _ = c.flight.Do(path, func() (any, error) { return nil, c.fetch(path, name) }) }()
			return name, nil
		}
	}
	result := c.flight.DoChan(path, func() (any, error) { return nil, c.fetch(path, name) })
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case got := <-result:
		return name, got.Err
	}
}

func (c *CatalogCache) fetch(path, name string) error {
	ctx, cancel := context.WithTimeout(context.Background(), catalogFetch)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.upstream+path, nil)
	if err != nil {
		return err
	}
	response, err := c.client.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode == http.StatusNotFound {
		return errArtMissing
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("upstream status %d", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, catalogMaxBody+1))
	if err != nil {
		return err
	}
	if len(body) > catalogMaxBody || !json.Valid(body) {
		return fmt.Errorf("upstream body is not a catalog (%d bytes)", len(body))
	}
	if err := os.MkdirAll(c.dir, 0o755); err != nil {
		return err
	}
	temp, err := os.CreateTemp(c.dir, ".catalog-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(temp.Name()) }()
	_, err = temp.Write(body)
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Rename(temp.Name(), name); err != nil {
		return err
	}
	if strings.Contains(path, "/catalog/") && c.art != nil {
		go c.warmArt(body, !strings.Contains(path, "genre="))
	}
	return nil
}

// warmArt baixa as capas de uma lista (e os fundos do topo dela, que viram o
// destaque) antes de alguem rolar ate a fileira.
func (c *CatalogCache) warmArt(body []byte, heroes bool) {
	var payload struct {
		Metas []struct {
			Poster     string `json:"poster"`
			Background string `json:"background"`
		} `json:"metas"`
	}
	if json.Unmarshal(body, &payload) != nil {
		return
	}
	for i, meta := range payload.Metas {
		if i >= catalogWarmPosters {
			break
		}
		c.art.Warm("w342", meta.Poster)
		if heroes && i < catalogWarmHeroes {
			c.art.Warm("w1280", meta.Background)
			c.art.Warm("w185", meta.Background)
		}
	}
}

// Refresh renova, de tempos em tempos, as listas que alguem usou nos ultimos
// dias: quem abrir o app encontra a lista nova, sem esperar.
func (c *CatalogCache) Refresh(ctx context.Context) {
	ticker := time.NewTicker(catalogRefreshEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		c.refreshOnce()
	}
}

func (c *CatalogCache) refreshOnce() {
	c.mu.Lock()
	var paths []string
	for path, at := range c.used {
		if c.now().Sub(at) > catalogKeepWarm {
			delete(c.used, path)
			continue
		}
		// Buscas nao se repetem sozinhas.
		if strings.Contains(path, "/catalog/") && !strings.Contains(path, "search=") {
			paths = append(paths, path)
		}
	}
	c.mu.Unlock()
	for _, path := range paths {
		name := c.file(path)
		if info, err := os.Stat(name); err == nil && c.now().Sub(info.ModTime()) < catalogFresh-catalogRefreshEvery/2 {
			continue
		}
		_, _, _ = c.flight.Do(path, func() (any, error) { return nil, c.fetch(path, name) })
	}
}
