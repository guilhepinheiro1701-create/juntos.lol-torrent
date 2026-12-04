package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const catalogTop = "/%7B%22language%22%3A%22pt-BR%22%7D/catalog/movie/tmdb.top.json"

func fakeCatalog(t *testing.T, upstream http.HandlerFunc) (*CatalogCache, *atomic.Int32, func(path string) *httptest.ResponseRecorder) {
	t.Helper()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		upstream(w, r)
	}))
	t.Cleanup(server.Close)
	catalogs := NewCatalogCache(t.TempDir(), nil)
	catalogs.upstream = server.URL
	engine := gin.New()
	engine.GET("/api/catalog/*path", catalogs.handle)
	engine.GET("/api/catalog-art/*path", catalogs.banners)
	get := func(path string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		if !strings.HasPrefix(path, "/api/") {
			path = "/api/catalog" + path
		}
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		return recorder
	}
	return catalogs, &calls, get
}

func TestCatalogServesFromDiskAfterFirstFetch(t *testing.T) {
	var asked string
	_, calls, get := fakeCatalog(t, func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.EscapedPath()
		_, _ = w.Write([]byte(`{"metas":[]}`))
	})
	first := get(catalogTop)
	require.Equal(t, http.StatusOK, first.Code)
	assert.JSONEq(t, `{"metas":[]}`, first.Body.String())
	assert.Equal(t, catalogTop, asked, "the path goes upstream exactly as the site wrote it")
	second := get(catalogTop)
	assert.Equal(t, http.StatusOK, second.Code)
	assert.Equal(t, int32(1), calls.Load())
}

func TestCatalogRejectsOtherPaths(t *testing.T) {
	_, calls, get := fakeCatalog(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{}`)) })
	for _, path := range []string{
		"/manifest.json",
		"/%7B%22language%22%3A%22pt-BR%22%7D/stream/movie/tt1.json",
		"/%7B%22language%22%3A%22xx%22%7D/catalog/movie/tmdb.top.json",
		"/%7B%22language%22%3A%22pt-BR%22%7D/catalog/movie/../../x.json",
		"/%7B%22language%22%3A%22pt-BR%22%7D/catalog/movie/a/b/c.json",
	} {
		assert.Equal(t, http.StatusNotFound, get(path).Code, path)
	}
	assert.Equal(t, int32(0), calls.Load())
}

func TestCatalogServesStaleWhileRefreshing(t *testing.T) {
	var body atomic.Value
	body.Store(`{"metas":[{"id":"old"}]}`)
	catalogs, calls, get := fakeCatalog(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(body.Load().(string))) })
	require.Equal(t, http.StatusOK, get(catalogTop).Code)
	old := time.Now().Add(-2 * catalogFresh)
	require.NoError(t, os.Chtimes(catalogs.file(catalogTop), old, old))
	body.Store(`{"metas":[{"id":"new"}]}`)
	stale := get(catalogTop)
	assert.JSONEq(t, `{"metas":[{"id":"old"}]}`, stale.Body.String(), "the old copy answers right away")
	assert.Eventually(t, func() bool { return calls.Load() == 2 }, 2*time.Second, 10*time.Millisecond)
	assert.Eventually(t, func() bool { return get(catalogTop).Body.String() == `{"metas":[{"id":"new"}]}` }, 2*time.Second, 10*time.Millisecond)
}

func TestCatalogUpstreamFailureIsNotStored(t *testing.T) {
	var fail atomic.Bool
	fail.Store(true)
	_, _, get := fakeCatalog(t, func(w http.ResponseWriter, _ *http.Request) {
		if fail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_, _ = w.Write([]byte(`not json`))
	})
	assert.Equal(t, http.StatusBadGateway, get(catalogTop).Code)
	fail.Store(false)
	assert.Equal(t, http.StatusBadGateway, get(catalogTop).Code, "a body that is not JSON is refused")
}

func TestCatalogRefreshRenewsUsedLists(t *testing.T) {
	catalogs, calls, get := fakeCatalog(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"metas":[]}`)) })
	require.Equal(t, http.StatusOK, get(catalogTop).Code)
	catalogs.refreshOnce()
	assert.Equal(t, int32(1), calls.Load(), "a fresh list is left alone")
	old := time.Now().Add(-catalogFresh)
	require.NoError(t, os.Chtimes(catalogs.file(catalogTop), old, old))
	catalogs.refreshOnce()
	assert.Equal(t, int32(2), calls.Load())
}

func TestArtWarmFetchesCatalogImagesOnce(t *testing.T) {
	art, calls, _ := fakeArt(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write([]byte("jpeg"))
	})
	art.Warm("w342", "https://image.tmdb.org/t/p/w342/ibZ6GSHtCeC7fLDJ2uyXNemgYwr.jpg")
	art.Warm("w342", "https://image.tmdb.org/t/p/original/ibZ6GSHtCeC7fLDJ2uyXNemgYwr.jpg")
	art.Warm("w342", "https://example.com/x.jpg")
	art.Warm("w9999", "https://image.tmdb.org/t/p/w342/ibZ6GSHtCeC7fLDJ2uyXNemgYwr.jpg")
	assert.Equal(t, int32(1), calls.Load())
}

func TestCatalogArtGivesTheFirstBanners(t *testing.T) {
	_, _, get := fakeCatalog(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"metas":[{"name":"Sem fundo","poster":"p0"},{"name":"A","poster":"p1","background":"b1"},{"name":"B","poster":"p2","background":"b2"}]}`))
	})
	response := get("/api/catalog-art" + catalogTop)
	require.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"art":[{"name":"A","poster":"p1","background":"b1"},{"name":"B","poster":"p2","background":"b2"}]}`, response.Body.String())
	assert.Equal(t, http.StatusNotFound, get("/api/catalog-art/%7B%22language%22%3A%22pt-BR%22%7D/meta/movie/tmdb:1.json").Code)
}
