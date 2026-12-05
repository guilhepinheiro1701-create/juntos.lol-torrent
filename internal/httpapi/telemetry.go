package httpapi

// Medidas de desempenho do app da TV (web/src/tv/telemetry.ts): um resumo
// por minuto de uso, so numeros. Ficam no log e as ultimas em memoria, para
// comparar uma TV com a outra e uma versao com a outra. So da rede de casa.

import (
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	telemetryKeep     = 200
	telemetryMaxBody  = 4 << 10
	telemetryMinEvery = 5 * time.Second
)

type tvTelemetry struct {
	At         time.Time        `json:"at"`
	From       string           `json:"from"`
	UA         string           `json:"ua"`
	Tier       string           `json:"tier"`
	Keys       int              `json:"keys"`
	KeyP50     int              `json:"keyP50"`
	KeyP90     int              `json:"keyP90"`
	KeyMax     int              `json:"keyMax"`
	LongTasks  int              `json:"longTasks"`
	LongMs     int              `json:"longMs"`
	LongMax    int              `json:"longMax"`
	Frames     int              `json:"frames"`
	SlowFrames int              `json:"slowFrames"`
	Marks      map[string]int64 `json:"marks"`
}

type TVTelemetry struct {
	now func() time.Time

	mu     sync.Mutex
	recent []tvTelemetry
	last   map[string]time.Time
}

func NewTVTelemetry() *TVTelemetry {
	return &TVTelemetry{now: time.Now, last: map[string]time.Time{}}
}

func (t *TVTelemetry) Register(r *gin.Engine) {
	local := r.Group("/api/tv", onlyLocal)
	local.POST("/telemetry", t.record)
	local.GET("/telemetry", t.list)
}

func clampInt(value, lo, hi int) int {
	return max(lo, min(hi, value))
}

func (t *TVTelemetry) record(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, telemetryMaxBody)
	var got tvTelemetry
	if err := c.ShouldBindJSON(&got); err != nil {
		c.Status(http.StatusBadRequest)
		return
	}
	host, _, _ := net.SplitHostPort(c.Request.RemoteAddr)
	now := t.now()
	t.mu.Lock()
	if now.Sub(t.last[host]) < telemetryMinEvery {
		t.mu.Unlock()
		c.Status(http.StatusTooManyRequests)
		return
	}
	t.last[host] = now
	// Numeros dentro de limites e textos curtos: e so para comparar.
	entry := tvTelemetry{
		At: now, From: host, UA: limitText(got.UA, 200), Tier: limitText(got.Tier, 12),
		Keys: clampInt(got.Keys, 0, 100000), KeyP50: clampInt(got.KeyP50, 0, 60000), KeyP90: clampInt(got.KeyP90, 0, 60000),
		KeyMax: clampInt(got.KeyMax, 0, 60000), LongTasks: clampInt(got.LongTasks, 0, 100000), LongMs: clampInt(got.LongMs, 0, 3600000),
		LongMax: clampInt(got.LongMax, 0, 600000), Frames: clampInt(got.Frames, 0, 1000000), SlowFrames: clampInt(got.SlowFrames, 0, 1000000),
		Marks: map[string]int64{},
	}
	for name, value := range got.Marks {
		if len(entry.Marks) >= 8 || len(name) > 32 {
			continue
		}
		entry.Marks[limitText(name, 32)] = max(0, min(600000, value))
	}
	t.recent = append(t.recent, entry)
	if len(t.recent) > telemetryKeep {
		t.recent = t.recent[len(t.recent)-telemetryKeep:]
	}
	t.mu.Unlock()
	slog.Info("tv telemetry", "from", entry.From, "tier", entry.Tier, "keys", entry.Keys, "keyP50", entry.KeyP50, "keyP90", entry.KeyP90,
		"keyMax", entry.KeyMax, "longTasks", entry.LongTasks, "longMs", entry.LongMs, "longMax", entry.LongMax,
		"frames", entry.Frames, "slowFrames", entry.SlowFrames, "marks", entry.Marks, "ua", entry.UA)
	c.Status(http.StatusNoContent)
}

func (t *TVTelemetry) list(c *gin.Context) {
	t.mu.Lock()
	out := append([]tvTelemetry(nil), t.recent...)
	t.mu.Unlock()
	c.JSON(http.StatusOK, out)
}

func limitText(value string, size int) string {
	value = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, value)
	if len(value) > size {
		return value[:size]
	}
	return value
}
