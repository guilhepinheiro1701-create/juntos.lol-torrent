package httpapi

// Produtoras e canais (Pixar, Marvel, HBO...) para os cartoes da TV.
//
// O catalogo (tmdb.elfhosted.com) nao filtra por produtora, e a API do TMDB
// pede uma chave que o servidor pode nao ter. A Wikidata sabe quem produziu,
// exibiu ou distribuiu cada titulo e o id dele no TMDB: dai saem os titulos
// mais conhecidos de cada produtora (pelo numero de paginas da Wikipedia), e
// a ficha de cada um vem do proprio catalogo, guardada no CatalogCache. A
// lista pronta fica guardada uma semana.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	studioFresh    = 7 * 24 * time.Hour
	studioPerType  = 30
	studioParallel = 6
	studioQuery    = 30 * time.Second
)

type studio struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// O logotipo, servido por este servidor (studioLogo).
	Logo string `json:"logo"`
	// O item da Wikidata e o arquivo do logotipo no Wikimedia Commons
	// (a propriedade P154 do item).
	item string
	file string
}

// A ordem e a dos cartoes na TV.
var studioList = withLogos([]studio{
	{ID: "pixar", Name: "Pixar", item: "Q127552", file: "Pixar logo.svg"},
	{ID: "disney", Name: "Disney", item: "Q191224", file: "Walt Disney Pictures text logo.svg"},
	{ID: "disney-animation", Name: "Disney Animation", item: "Q1047410", file: "Walt Disney Animation Studios Logo.svg"},
	{ID: "marvel", Name: "Marvel Studios", item: "Q367466", file: "Marvel Studios 2016 logo.svg"},
	{ID: "lucasfilm", Name: "Lucasfilm", item: "Q242446", file: "Lucasfilm logo.svg"},
	{ID: "dreamworks", Name: "DreamWorks", item: "Q500088", file: "DreamWorks2016.svg"},
	{ID: "illumination", Name: "Illumination", item: "Q1189512", file: "Illumination Entertainment logo.svg"},
	{ID: "ghibli", Name: "Studio Ghibli", item: "Q182950", file: "Studio Ghibli.svg"},
	{ID: "hbo", Name: "HBO", item: "Q23633", file: "HBO logo.svg"},
	{ID: "netflix", Name: "Netflix", item: "Q907311", file: "Netflix 2015 logo.svg"},
	{ID: "warner", Name: "Warner Bros.", item: "Q126399", file: "Warner Bros. 2026.svg"},
	{ID: "universal", Name: "Universal", item: "Q168383", file: "Universal Pictures 2021 (Blue).svg"},
	{ID: "paramount", Name: "Paramount", item: "Q159846", file: "Paramount Pictures Logo 2025.svg"},
	{ID: "a24", Name: "A24", item: "Q16248298", file: "A24 logo.svg"},
	{ID: "blumhouse", Name: "Blumhouse", item: "Q16984664", file: "Blumhouse Productions logo.svg"},
})

func withLogos(list []studio) []studio {
	for i := range list {
		list[i].Logo = "/api/studios/" + list[i].ID + "/logo"
	}
	return list
}

type studioMeta struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	Name        string `json:"name"`
	Poster      string `json:"poster,omitempty"`
	Background  string `json:"background,omitempty"`
	ReleaseInfo string `json:"releaseInfo,omitempty"`
	Description string `json:"description,omitempty"`
	links       int
}

type Studios struct {
	dir      string
	wdAPI    string
	commons  string
	client   *http.Client
	catalogs *CatalogCache
	flight   singleflight.Group
	now      func() time.Time
}

func NewStudios(dir string, catalogs *CatalogCache) *Studios {
	return &Studios{
		dir:     dir,
		wdAPI:   "https://query.wikidata.org/sparql",
		commons: "https://commons.wikimedia.org/wiki/Special:FilePath/",
		// O Commons redireciona o arquivo para a miniatura; so dentro da Wikimedia.
		client: &http.Client{Timeout: studioQuery, CheckRedirect: func(request *http.Request, via []*http.Request) error {
			if len(via) > 3 || !wikimediaHost[request.URL.Host] {
				return http.ErrUseLastResponse
			}
			return nil
		}},
		catalogs: catalogs,
		now:      time.Now,
	}
}

func (s *Studios) Register(api *gin.RouterGroup) {
	api.GET("/studios", func(c *gin.Context) { c.JSON(http.StatusOK, studioList) })
	api.GET("/studios/:id", s.handle)
	api.GET("/studios/:id/logo", s.logo)
}

const studioLogoMax = 2 << 20

var wikimediaHost = map[string]bool{"commons.wikimedia.org": true, "upload.wikimedia.org": true, "thumb.wikimedia.org": true}

// logo entrega o logotipo da produtora: um PNG de 500 px de largura, que o
// proprio Commons gera a partir do SVG (a TV antiga nao precisa abrir SVG de
// fora). Baixado uma vez e guardado.
func (s *Studios) logo(c *gin.Context) {
	item, ok := findStudio(c.Param("id"))
	if !ok || item.file == "" {
		c.Status(http.StatusNotFound)
		return
	}
	name := filepath.Join(s.dir, "logos", item.ID+".png")
	if _, err := os.Stat(name); err != nil {
		_, err, _ := s.flight.Do("logo/"+item.ID, func() (any, error) { return nil, s.fetchLogo(c.Request.Context(), item, name) })
		if err != nil {
			slog.WarnContext(c.Request.Context(), "studio logo failed", "studio", item.ID, "error", err)
			c.Header("Cache-Control", "no-store")
			c.Status(http.StatusBadGateway)
			return
		}
	}
	c.Header("Cache-Control", "public, max-age=604800")
	c.Header("Content-Type", "image/png")
	c.File(name)
}

func (s *Studios) fetchLogo(ctx context.Context, item studio, name string) error {
	ctx, cancel := context.WithTimeout(ctx, studioQuery)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.commons+url.PathEscape(strings.ReplaceAll(item.file, " ", "_"))+"?width=500", nil)
	if err != nil {
		return err
	}
	request.Header.Set("User-Agent", "juntos-local/1.0")
	response, err := s.client.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("commons status %d", response.StatusCode)
	}
	if response.Header.Get("Content-Type") != "image/png" {
		return fmt.Errorf("commons type %q", response.Header.Get("Content-Type"))
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, studioLogoMax+1))
	if err != nil {
		return err
	}
	if len(body) == 0 || len(body) > studioLogoMax {
		return fmt.Errorf("logo has %d bytes", len(body))
	}
	return writeAtomic(filepath.Dir(name), filepath.Base(name), body)
}

func findStudio(id string) (studio, bool) {
	for _, item := range studioList {
		if item.ID == id {
			return item, true
		}
	}
	return studio{}, false
}

func (s *Studios) handle(c *gin.Context) {
	item, ok := findStudio(c.Param("id"))
	if !ok {
		c.Status(http.StatusNotFound)
		return
	}
	name := filepath.Join(s.dir, item.ID+".json")
	info, err := os.Stat(name)
	switch {
	case err == nil && s.now().Sub(info.ModTime()) < studioFresh:
	case err == nil:
		go func() {
			_, _, _ = s.flight.Do(item.ID, func() (any, error) { return nil, s.build(context.Background(), item) })
		}()
	default:
		result := s.flight.DoChan(item.ID, func() (any, error) { return nil, s.build(context.Background(), item) })
		select {
		case <-c.Request.Context().Done():
			return
		case got := <-result:
			if got.Err != nil {
				slog.WarnContext(c.Request.Context(), "studio build failed", "studio", item.ID, "error", got.Err)
				c.Status(http.StatusBadGateway)
				return
			}
		}
	}
	c.Header("Cache-Control", "no-cache")
	c.Header("Content-Type", "application/json; charset=utf-8")
	c.File(name)
}

// Warm monta, uma por vez, as listas que ainda nao existem ou ja venceram.
func (s *Studios) Warm(ctx context.Context) {
	for _, item := range studioList {
		if ctx.Err() != nil {
			return
		}
		logo := filepath.Join(s.dir, "logos", item.ID+".png")
		if _, err := os.Stat(logo); err != nil {
			if err := s.fetchLogo(ctx, item, logo); err != nil {
				slog.Warn("studio logo failed", "studio", item.ID, "error", err)
			}
		}
		name := filepath.Join(s.dir, item.ID+".json")
		if info, err := os.Stat(name); err == nil && s.now().Sub(info.ModTime()) < studioFresh {
			continue
		}
		_, err, _ := s.flight.Do(item.ID, func() (any, error) { return nil, s.build(ctx, item) })
		if err != nil {
			slog.Warn("studio build failed", "studio", item.ID, "error", err)
		}
	}
}

type titleRef struct {
	kind  string
	tmdb  string
	links int
}

func (s *Studios) build(ctx context.Context, item studio) error {
	var refs []titleRef
	for _, kind := range []struct{ name, property string }{{"movie", "P4947"}, {"series", "P4983"}} {
		found, err := s.query(ctx, item.item, kind.property)
		if err != nil {
			return err
		}
		for _, ref := range found {
			ref.kind = kind.name
			refs = append(refs, ref)
		}
	}
	sort.SliceStable(refs, func(i, j int) bool { return refs[i].links > refs[j].links })

	metas := make([]*studioMeta, len(refs))
	var wait sync.WaitGroup
	slots := make(chan struct{}, studioParallel)
	for i, ref := range refs {
		wait.Add(1)
		go func() {
			defer wait.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			metas[i] = s.meta(ctx, ref)
		}()
	}
	wait.Wait()
	out := struct {
		Metas []*studioMeta `json:"metas"`
	}{Metas: []*studioMeta{}}
	for _, meta := range metas {
		if meta != nil && meta.Poster != "" {
			out.Metas = append(out.Metas, meta)
		}
	}
	if len(out.Metas) == 0 {
		return fmt.Errorf("no titles for %s", item.ID)
	}
	body, err := json.Marshal(out)
	if err != nil {
		return err
	}
	return writeAtomic(s.dir, item.ID+".json", body)
}

// query pede a Wikidata os titulos de um tipo ligados a produtora: produzido
// (P272) ou exibido originalmente (P449) por ela, e os filmes distribuidos
// (P750: os filmes originais de um servico de streaming); ja lancados, os
// mais conhecidos primeiro. Series distribuidas ficam de fora: um servico
// distribui muita serie que nao e dele.
func (s *Studios) query(ctx context.Context, item, property string) ([]titleRef, error) {
	links := "wdt:P272|wdt:P449"
	if property == "P4947" {
		links += "|wdt:P750"
	}
	sparql := fmt.Sprintf(`SELECT ?tmdb (MAX(?l) AS ?links) WHERE {
  ?w %s wd:%s ; wdt:%s ?tmdb ; wikibase:sitelinks ?l .
  FILTER NOT EXISTS { ?w wdt:P577 ?d . FILTER(?d > NOW()) }
} GROUP BY ?tmdb ORDER BY DESC(?links) LIMIT %d`, links, item, property, studioPerType)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.wdAPI+"?format=json&query="+url.QueryEscape(sparql), nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Accept", "application/sparql-results+json")
	request.Header.Set("User-Agent", "juntos-local/1.0")
	response, err := s.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("wikidata status %d", response.StatusCode)
	}
	var body struct {
		Results struct {
			Bindings []struct {
				TMDB  struct{ Value string } `json:"tmdb"`
				Links struct{ Value string } `json:"links"`
			} `json:"bindings"`
		} `json:"results"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, catalogMaxBody)).Decode(&body); err != nil {
		return nil, err
	}
	var refs []titleRef
	for _, binding := range body.Results.Bindings {
		if _, err := strconv.Atoi(binding.TMDB.Value); err != nil {
			continue
		}
		links, _ := strconv.Atoi(binding.Links.Value)
		refs = append(refs, titleRef{tmdb: binding.TMDB.Value, links: links})
	}
	return refs, nil
}

// meta busca a ficha no catalogo (pelo CatalogCache, que guarda) e fica so
// com o que um cartao precisa.
func (s *Studios) meta(ctx context.Context, ref titleRef) *studioMeta {
	path := "/%7B%22language%22%3A%22pt-BR%22%7D/meta/" + ref.kind + "/tmdb%3A" + ref.tmdb + ".json"
	name, err := s.catalogs.load(ctx, path)
	if err != nil {
		return nil
	}
	raw, err := os.ReadFile(name)
	if err != nil {
		return nil
	}
	var body struct {
		Meta studioMeta `json:"meta"`
	}
	if json.Unmarshal(raw, &body) != nil || body.Meta.Name == "" {
		return nil
	}
	meta := body.Meta
	meta.ID = "tmdb:" + ref.tmdb
	meta.Type = ref.kind
	meta.links = ref.links
	if s.catalogs.art != nil {
		go s.catalogs.art.Warm("w342", meta.Poster)
	}
	return &meta
}
