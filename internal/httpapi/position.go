package httpapi

import (
	"log/slog"
	"net/http"
	"regexp"

	"github.com/gin-gonic/gin"

	"github.com/giulianoo0/ss/internal/room"
)

const maxPositionBodyBytes = 1 << 10

// PositionHooks is what a viewer's report is good for. Both are nil-safe.
//
// Follow moves production to where the viewer actually is: seeking past what
// the fleet has produced is what makes it produce from there. The socket used
// to carry this for free, because the server saw every seek; now the browser
// has to say so.
//
// Seen keeps the room alive. Abandonment is no longer "nobody is connected" —
// it is "nobody has said anything for a while".
//
// Leave is the viewer closing the room: whatever the fleet is still producing
// for it stops now, instead of holding the worker's only remux slot until the
// janitor gets to it — which is what made the second title fail to start.
type PositionHooks struct {
	Follow func(roomID string, positionMs int64)
	Seen   func(roomID string)
	Leave  func(roomID string)
}

// playbackReport is how playback is going on the viewer's screen, so a stall on
// a TV nobody can inspect shows up in this server's log as what it was: missing
// video (Starved) or a screen that could not keep up (Hiccups). It carries no
// title and no address.
type playbackReport struct {
	Width          int    `json:"width"`
	Height         int    `json:"height"`
	Codecs         string `json:"codecs"`
	Frames         int    `json:"frames"`
	Dropped        int    `json:"dropped"`
	DroppedWithBar int    `json:"droppedWithBar"`
	AheadMs        int    `json:"aheadMs"`
	Starved        int    `json:"starved"`
	Hiccups        int    `json:"hiccups"`
	BufferFull     int    `json:"bufferFull"`
	SlowestKbps    int    `json:"slowestKbps"`
	MedianKbps     int    `json:"medianKbps"`
	Tizen          bool   `json:"tizen"`
	AVPlay         bool   `json:"avplay"`

	// Short freezes of the picture, and how many came right after the screen
	// took in a segment (which took AppendMedianMs, at most AppendMaxMs).
	AppendMedianMs     int `json:"appendMedianMs"`
	AppendMaxMs        int `json:"appendMaxMs"`
	Hitches            int `json:"hitches"`
	HitchesAfterAppend int `json:"hitchesAfterAppend"`
	Blocked            int `json:"blocked"`
}

var playbackCodecsRe = regexp.MustCompile(`^[A-Za-z0-9.,_-]{0,60}$`)

func logPlayback(c *gin.Context, p *playbackReport) {
	if p == nil || !playbackCodecsRe.MatchString(p.Codecs) {
		return
	}
	slog.InfoContext(c.Request.Context(), "playback",
		"width", p.Width, "height", p.Height, "codecs", p.Codecs,
		"frames", p.Frames, "dropped", p.Dropped, "dropped_with_bar", p.DroppedWithBar,
		"ahead_ms", p.AheadMs, "starved", p.Starved, "hiccups", p.Hiccups,
		"buffer_full", p.BufferFull, "slowest_kbps", p.SlowestKbps, "median_kbps", p.MedianKbps,
		"append_median_ms", p.AppendMedianMs, "append_max_ms", p.AppendMaxMs,
		"hitches", p.Hitches, "hitches_after_append", p.HitchesAfterAppend, "blocked", p.Blocked,
		"tizen", p.Tizen, "avplay", p.AVPlay)
}

type positionRequest struct {
	OwnerToken string `json:"ownerToken"`
	MemberID   string `json:"memberId"`
	Capability string `json:"capability"`
	PositionMs *int64 `json:"positionMs" binding:"required"`
	// Playback comes along now and then, only from the TV.
	Playback *playbackReport `json:"playback"`
}

// RegisterPositionRoute mounts the viewer's position report.
func RegisterPositionRoute(rg *gin.RouterGroup, store *room.Store, authorizer memberAuthorizer, hooks PositionHooks) {
	rg.POST("/rooms/:id/position", reportPosition(store, authorizer, hooks))
	rg.POST("/rooms/:id/leave", leaveRoom(store, authorizer, hooks))
}

type leaveRequest struct {
	OwnerToken string `json:"ownerToken"`
	MemberID   string `json:"memberId"`
	Capability string `json:"capability"`
}

// leaveRoom answers 204 for a room that is already gone: leaving twice, or
// after the janitor, is not an error the viewer can do anything about.
func leaveRoom(store *room.Store, authorizer memberAuthorizer, hooks PositionHooks) gin.HandlerFunc {
	return func(c *gin.Context) {
		roomID := c.Param("id")
		if !validMediaRoomID(roomID) {
			c.Status(http.StatusNotFound)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxPositionBodyBytes)
		var req leaveRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
			return
		}
		storedRoom, ok := loadLiveRoom(c, store, roomID)
		if !ok {
			return
		}
		if !authorizeController(c, storedRoom, authorizer, req.OwnerToken, req.MemberID, req.Capability) {
			return
		}
		if hooks.Leave != nil {
			hooks.Leave(roomID)
		}
		c.Status(http.StatusNoContent)
	}
}

func reportPosition(store *room.Store, authorizer memberAuthorizer, hooks PositionHooks) gin.HandlerFunc {
	return func(c *gin.Context) {
		roomID := c.Param("id")
		if !validMediaRoomID(roomID) {
			c.Status(http.StatusNotFound)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxPositionBodyBytes)
		var req positionRequest
		if err := c.ShouldBindJSON(&req); err != nil || *req.PositionMs < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
			return
		}
		storedRoom, ok := loadLiveRoom(c, store, roomID)
		if !ok {
			return
		}
		if !authorizeController(c, storedRoom, authorizer, req.OwnerToken, req.MemberID, req.Capability) {
			return
		}
		logPlayback(c, req.Playback)
		if hooks.Seen != nil {
			hooks.Seen(roomID)
		}
		if hooks.Follow != nil {
			// Follow debounces on its own, so a viewer reporting on a timer
			// cannot turn a steady position into steady work.
			hooks.Follow(roomID, *req.PositionMs)
		}
		c.Status(http.StatusNoContent)
	}
}
