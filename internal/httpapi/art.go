package httpapi

// Capas e fundos do TMDB, guardados neste servidor.
//
// A TV pedia cada imagem direto a internet. Guardada aqui, ela e baixada uma
// vez e depois vem pela rede de casa, mesmo com a internet fora do ar. Como a
// pagina e a imagem passam a ter a mesma origem, a TV tambem pode ler as cores.
//
// So busca imagens do TMDB: tamanho de uma lista, nome de arquivo sem barras,
// endereco fixo e sem seguir redirecionamentos.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	artMaxFile   = 8 << 20
	artMaxTotal  = 1 << 30
	artFetchTime = 15 * time.Second
	// Uma abertura do app pede dezenas de capas de uma vez.
	artParallel = 12
	// De quanto em quanto tempo o uso de uma imagem e anotado na data dela.
	artTouch = 24 * time.Hour
)

var (
	artSizes = map[string]bool{"w185": true, "w342": true, "w500": true, "w780": true, "w1280": true}
	artFile  = regexp.MustCompile(`^[A-Za-z0-9]{8,64}\.(jpg|png|webp)$`)
	artTypes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true}

	errArtMissing = errors.New("no such image")
)

type ArtCache struct {
	dir      string
	upstream string
	maxTotal int64
	client   *http.Client
	flight   singleflight.Group
	slots    chan struct{}

	mu     sync.Mutex
	total  int64
	walked bool
}

func NewArtCache(dir string) *ArtCache {
	return &ArtCache{
		dir:      dir,
		upstream: "https://image.tmdb.org/t/p",
		maxTotal: artMaxTotal,
		client: &http.Client{
			Timeout:       artFetchTime,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		slots: make(chan struct{}, artParallel),
	}
}

func (a *ArtCache) handle(c *gin.Context) {
	size, file := c.Param("size"), c.Param("file")
	if !artSizes[size] || !artFile.MatchString(file) {
		c.Status(http.StatusNotFound)
		return
	}
	name := filepath.Join(a.dir, size, file)
	info, err := os.Stat(name)
	if err != nil {
		// Quem desistiu de esperar nao cancela a busca dos outros.
		result := a.flight.DoChan(size+"/"+file, func() (any, error) { return nil, a.fetch(size, file, name) })
		select {
		case <-c.Request.Context().Done():
			return
		case got := <-result:
			err = got.Err
		}
		if err != nil {
			c.Header("Cache-Control", "no-store")
			if errors.Is(err, errArtMissing) {
				c.Status(http.StatusNotFound)
				return
			}
			slog.WarnContext(c.Request.Context(), "art fetch failed", "size", size, "error", err)
			c.Status(http.StatusBadGateway)
			return
		}
	} else if time.Since(info.ModTime()) > artTouch {
		// A limpeza apaga primeiro o que faz mais tempo que ninguem ve.
		now := time.Now()
		_ = os.Chtimes(name, now, now)
	}
	// O nome do arquivo muda quando a imagem muda.
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.File(name)
}

// O endereco de uma imagem do TMDB, como vem no catalogo.
var artTMDB = regexp.MustCompile(`^https?://image\.tmdb\.org/t/p/(?:original|w\d+)/([A-Za-z0-9]{8,64}\.(?:jpg|png|webp))$`)

// Warm baixa uma imagem do catalogo antes de alguem pedir. Espera a vez (no
// maximo artParallel buscas juntas) e ignora o que nao for do TMDB.
func (a *ArtCache) Warm(size, url string) {
	match := artTMDB.FindStringSubmatch(url)
	if match == nil || !artSizes[size] {
		return
	}
	file := match[1]
	name := filepath.Join(a.dir, size, file)
	if _, err := os.Stat(name); err == nil {
		return
	}
	_, _, _ = a.flight.Do(size+"/"+file, func() (any, error) { return nil, a.fetch(size, file, name) })
}

func (a *ArtCache) fetch(size, file, name string) error {
	// Quem chegou logo depois de outra busca terminar ja encontra a imagem.
	if _, err := os.Stat(name); err == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), artFetchTime)
	defer cancel()
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	case <-ctx.Done():
		return ctx.Err()
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, a.upstream+"/"+size+"/"+file, nil)
	if err != nil {
		return err
	}
	response, err := a.client.Do(request)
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
	if !artTypes[response.Header.Get("Content-Type")] {
		return fmt.Errorf("upstream type %q", response.Header.Get("Content-Type"))
	}

	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	// Escrita a parte e renomeada: nunca se serve uma imagem pela metade.
	temp, err := os.CreateTemp(filepath.Dir(name), ".art-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(temp.Name()) }()
	written, err := io.Copy(temp, io.LimitReader(response.Body, artMaxFile+1))
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	switch {
	case err != nil:
		return err
	case written == 0 || written > artMaxFile:
		return fmt.Errorf("image has %d bytes", written)
	}
	if err := os.Rename(temp.Name(), name); err != nil {
		return err
	}
	a.added(written)
	return nil
}

// added keeps the folder under its limit, oldest use first.
func (a *ArtCache) added(size int64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.total += size
	if a.walked && a.total <= a.maxTotal {
		return
	}
	type stored struct {
		name string
		size int64
		used time.Time
	}
	var files []stored
	a.total = 0
	_ = filepath.WalkDir(a.dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !artFile.MatchString(entry.Name()) {
			return nil
		}
		if info, err := entry.Info(); err == nil {
			files = append(files, stored{name, info.Size(), info.ModTime()})
			a.total += info.Size()
		}
		return nil
	})
	a.walked = true
	if a.total <= a.maxTotal {
		return
	}
	sort.Slice(files, func(i, j int) bool { return files[i].used.Before(files[j].used) })
	for _, file := range files {
		// Folga de um quinto, para nao limpar de novo a cada imagem.
		if a.total <= a.maxTotal/5*4 {
			return
		}
		if os.Remove(file.name) == nil {
			a.total -= file.size
		}
	}
}
