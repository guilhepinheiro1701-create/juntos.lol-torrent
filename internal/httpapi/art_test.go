package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fakeArt(t *testing.T, upstream http.HandlerFunc) (*ArtCache, *atomic.Int32, func(path string) *httptest.ResponseRecorder) {
	t.Helper()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		upstream(w, r)
	}))
	t.Cleanup(server.Close)
	art := NewArtCache(t.TempDir())
	art.upstream = server.URL
	engine := gin.New()
	engine.GET("/art/:size/:file", art.handle)
	return art, &calls, func(path string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		return response
	}
}

func fakeJPEG(body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write([]byte(body))
	}
}

func TestArtIsFetchedOnceAndThenServedFromDisk(t *testing.T) {
	_, calls, get := fakeArt(t, func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/w342/abcDEF123456.jpg", r.URL.Path)
		time.Sleep(20 * time.Millisecond)
		fakeJPEG("poster")(w, r)
	})
	var wait sync.WaitGroup
	for i := 0; i < 8; i++ {
		wait.Add(1)
		go func() {
			defer wait.Done()
			response := get("/art/w342/abcDEF123456.jpg")
			assert.Equal(t, http.StatusOK, response.Code)
			assert.Equal(t, "poster", response.Body.String())
		}()
	}
	wait.Wait()
	response := get("/art/w342/abcDEF123456.jpg")
	require.Equal(t, "poster", response.Body.String())
	require.Equal(t, "image/jpeg", response.Header().Get("Content-Type"))
	require.Contains(t, response.Header().Get("Cache-Control"), "immutable")
	require.EqualValues(t, 1, calls.Load())
}

func TestArtOnlyAsksForKnownSizesAndPlainFileNames(t *testing.T) {
	_, calls, get := fakeArt(t, fakeJPEG("x"))
	for _, path := range []string{
		"/art/original/abcDEF123456.jpg",
		"/art/w9999/abcDEF123456.jpg",
		"/art/w342/abcDEF123456.svg",
		"/art/w342/..%2f..%2fsecret.jpg",
		"/art/w342/abc.jpg",
		"/art/w342/abcDEF123456.jpg.html",
		"/art/w342/.art-abcDEF12.jpg",
	} {
		require.NotEqual(t, http.StatusOK, get(path).Code, path)
	}
	require.Zero(t, calls.Load())
}

func TestArtKeepsNothingThatIsNotAWholeImage(t *testing.T) {
	for name, upstream := range map[string]http.HandlerFunc{
		"page": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte("<b>"))
		},
		"redirect": func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "http://127.0.0.1:1/x", http.StatusFound)
		},
		"error":   func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusInternalServerError) },
		"empty":   fakeJPEG(""),
		"too big": fakeJPEG(strings.Repeat("x", artMaxFile+1)),
		"cut": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/jpeg")
			w.Header().Set("Content-Length", "100")
			_, _ = w.Write([]byte("half"))
		},
	} {
		t.Run(name, func(t *testing.T) {
			art, _, get := fakeArt(t, upstream)
			response := get("/art/w342/abcDEF123456.jpg")
			require.Equal(t, http.StatusBadGateway, response.Code)
			require.Equal(t, "no-store", response.Header().Get("Cache-Control"))
			left, err := filepath.Glob(filepath.Join(art.dir, "w342", "*"))
			require.NoError(t, err)
			require.Empty(t, left)
		})
	}
	_, _, get := fakeArt(t, http.NotFound)
	require.Equal(t, http.StatusNotFound, get("/art/w342/abcDEF123456.jpg").Code)
}

func TestArtDropsWhatWasUsedLongestAgo(t *testing.T) {
	art, _, get := fakeArt(t, fakeJPEG(strings.Repeat("x", 100)))
	art.maxTotal = 350
	stored := func(file string) string { return filepath.Join(art.dir, "w342", file) }
	for i, file := range []string{"aaaaaaaa1.jpg", "aaaaaaaa2.jpg", "aaaaaaaa3.jpg"} {
		require.Equal(t, http.StatusOK, get("/art/w342/"+file).Code)
		used := time.Now().Add(time.Duration(i-10) * 48 * time.Hour)
		require.NoError(t, os.Chtimes(stored(file), used, used))
	}
	// Vista de novo: deixa de ser a mais antiga.
	require.Equal(t, http.StatusOK, get("/art/w342/aaaaaaaa1.jpg").Code)
	require.Equal(t, http.StatusOK, get("/art/w342/aaaaaaaa4.jpg").Code)
	require.FileExists(t, stored("aaaaaaaa1.jpg"))
	require.NoFileExists(t, stored("aaaaaaaa2.jpg"))
	require.FileExists(t, stored("aaaaaaaa4.jpg"))
}
