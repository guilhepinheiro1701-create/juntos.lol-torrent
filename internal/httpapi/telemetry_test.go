package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTVTelemetryKeepsBoundedSummaries(t *testing.T) {
	telemetry := NewTVTelemetry()
	clock := time.Now()
	telemetry.now = func() time.Time { return clock }
	engine := gin.New()
	telemetry.Register(engine)
	post := func(from, body string) int {
		request := httptest.NewRequest(http.MethodPost, "/api/tv/telemetry", bytes.NewBufferString(body))
		request.RemoteAddr = from
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}
	body := `{"ua":"Tizen 6.0\u0000x","tier":"legacy","keys":40,"keyP50":30,"keyP90":-5,"keyMax":99999999,"marks":{"abertura":2100}}`
	assert.Equal(t, http.StatusNoContent, post("192.168.0.31:5000", body))
	assert.Equal(t, http.StatusTooManyRequests, post("192.168.0.31:5000", body), "one summary every few seconds per TV")
	assert.Equal(t, http.StatusForbidden, post("203.0.113.4:5000", body))
	assert.Equal(t, http.StatusBadRequest, post("192.168.0.32:5000", "not json"))
	assert.Equal(t, http.StatusBadRequest, post("192.168.0.33:5000", `{"ua":"`+string(bytes.Repeat([]byte("a"), telemetryMaxBody))+`"}`), "bigger than 4 KB")
}

func TestTVTelemetryList(t *testing.T) {
	telemetry := NewTVTelemetry()
	engine := gin.New()
	telemetry.Register(engine)
	request := httptest.NewRequest(http.MethodPost, "/api/tv/telemetry", bytes.NewBufferString(`{"ua":"Tizen 6.0\u0000x","tier":"legacy","keys":40,"keyP90":-5,"keyMax":99999999,"marks":{"abertura":2100}}`))
	request.RemoteAddr = "192.168.0.31:5000"
	request.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(httptest.NewRecorder(), request)

	list := httptest.NewRequest(http.MethodGet, "/api/tv/telemetry", nil)
	list.RemoteAddr = "192.168.0.31:5000"
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, list)
	var got []tvTelemetry
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &got))
	require.Len(t, got, 1)
	assert.Equal(t, "Tizen 6.0x", got[0].UA, "control characters are dropped")
	assert.Equal(t, 0, got[0].KeyP90)
	assert.Equal(t, 60000, got[0].KeyMax)
	assert.Equal(t, int64(2100), got[0].Marks["abertura"])
}
