package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStudioListComesFromWikidataAndCatalog(t *testing.T) {
	var queries atomic.Int32
	wikidata := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		queries.Add(1)
		query := r.URL.Query().Get("query")
		assert.Contains(t, query, "wd:Q127552")
		if strings.Contains(query, "P4947") {
			_, _ = w.Write([]byte(`{"results":{"bindings":[{"tmdb":{"value":"862"},"links":{"value":"90"}},{"tmdb":{"value":"bad"},"links":{"value":"5"}},{"tmdb":{"value":"12"},"links":{"value":"70"}}]}}`))
			return
		}
		_, _ = w.Write([]byte(`{"results":{"bindings":[{"tmdb":{"value":"500"},"links":{"value":"80"}}]}}`))
	}))
	t.Cleanup(wikidata.Close)
	addon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "movie/tmdb:862.json"):
			_, _ = w.Write([]byte(`{"meta":{"name":"Toy Story","poster":"https://image.tmdb.org/t/p/w342/abcdefgh1.jpg","releaseInfo":"1995"}}`))
		case strings.HasSuffix(r.URL.Path, "series/tmdb:500.json"):
			_, _ = w.Write([]byte(`{"meta":{"name":"Uma Serie","poster":"https://image.tmdb.org/t/p/w342/abcdefgh2.jpg"}}`))
		case strings.HasSuffix(r.URL.Path, "movie/tmdb:12.json"):
			// Sem capa: fica de fora.
			_, _ = w.Write([]byte(`{"meta":{"name":"Sem Capa"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(addon.Close)

	catalogs := NewCatalogCache(t.TempDir(), nil)
	catalogs.upstream = addon.URL
	studios := NewStudios(t.TempDir(), catalogs)
	studios.wdAPI = wikidata.URL
	engine := gin.New()
	studios.Register(engine.Group("/api"))

	get := func(path string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		return recorder
	}
	list := get("/api/studios")
	require.Equal(t, http.StatusOK, list.Code)
	assert.Contains(t, list.Body.String(), `{"id":"pixar","name":"Pixar","logo":"/api/studios/pixar/logo"}`)

	first := get("/api/studios/pixar")
	require.Equal(t, http.StatusOK, first.Code, first.Body.String())
	var body struct {
		Metas []struct{ ID, Type, Name string }
	}
	require.NoError(t, json.Unmarshal(first.Body.Bytes(), &body))
	require.Len(t, body.Metas, 2)
	assert.Equal(t, "tmdb:862", body.Metas[0].ID, "the best known title comes first")
	assert.Equal(t, "movie", body.Metas[0].Type)
	assert.Equal(t, "series", body.Metas[1].Type)

	assert.Equal(t, http.StatusOK, get("/api/studios/pixar").Code)
	assert.Equal(t, int32(2), queries.Load(), "the list is kept, not rebuilt on every visit")
	assert.Equal(t, http.StatusNotFound, get("/api/studios/nao-existe").Code)
}
