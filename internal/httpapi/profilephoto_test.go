package httpapi

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type photoServer struct {
	photos *ProfilePhotos
	engine *gin.Engine
	clock  time.Time
}

func newPhotoServer(t *testing.T) *photoServer {
	t.Helper()
	s := &photoServer{photos: NewProfilePhotos(t.TempDir()), engine: gin.New(), clock: time.Now()}
	s.photos.now = func() time.Time { return s.clock }
	s.photos.Register(s.engine)
	return s
}

func (s *photoServer) do(method, path, from string, body *bytes.Buffer, contentType string, headers ...string) *httptest.ResponseRecorder {
	if body == nil {
		body = &bytes.Buffer{}
	}
	request := httptest.NewRequest(method, path, body)
	request.RemoteAddr = from
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		request.Header.Set(headers[i], headers[i+1])
	}
	recorder := httptest.NewRecorder()
	s.engine.ServeHTTP(recorder, request)
	return recorder
}

const fromHome = "192.168.0.50:51000"

func (s *photoServer) token(t *testing.T) string {
	t.Helper()
	response := s.do(http.MethodPost, "/api/profile-photos/tokens", fromHome, nil, "")
	require.Equal(t, http.StatusOK, response.Code)
	var got struct{ Token, Path string }
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &got))
	assert.Equal(t, "/foto/"+got.Token, got.Path)
	return got.Token
}

func photoForm(t *testing.T, data []byte) (*bytes.Buffer, string) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("photo", "foto.jpg")
	require.NoError(t, err)
	_, _ = part.Write(data)
	require.NoError(t, writer.Close())
	return &body, writer.FormDataContentType()
}

func testPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 200, 255})
		}
	}
	var out bytes.Buffer
	require.NoError(t, png.Encode(&out, img))
	return out.Bytes()
}

func TestProfilePhotoUploadFlow(t *testing.T) {
	s := newPhotoServer(t)
	token := s.token(t)

	page := s.do(http.MethodGet, "/foto/"+token, fromHome, nil, "")
	assert.Equal(t, http.StatusOK, page.Code)
	assert.Contains(t, page.Body.String(), "Foto do perfil")

	status := s.do(http.MethodGet, "/api/profile-photos/tokens/"+token, fromHome, nil, "")
	assert.JSONEq(t, `{"status":"waiting"}`, status.Body.String())

	body, kind := photoForm(t, testPNG(t, 1200, 800))
	upload := s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind)
	require.Equal(t, http.StatusOK, upload.Code, upload.Body.String())
	var saved struct{ Photo string }
	require.NoError(t, json.Unmarshal(upload.Body.Bytes(), &saved))

	status = s.do(http.MethodGet, "/api/profile-photos/tokens/"+token, fromHome, nil, "")
	assert.JSONEq(t, `{"status":"done","photo":"`+saved.Photo+`"}`, status.Body.String())

	served := s.do(http.MethodGet, saved.Photo, "8.8.8.8:1", nil, "")
	require.Equal(t, http.StatusOK, served.Code)
	decoded, format, err := image.Decode(bytes.NewReader(served.Body.Bytes()))
	require.NoError(t, err)
	assert.Equal(t, "jpeg", format)
	assert.Equal(t, image.Rect(0, 0, photoSide, photoSide), decoded.Bounds(), "center square, resized on the server")

	// Uso unico: o mesmo codigo nao aceita outra foto nem abre a pagina.
	body, kind = photoForm(t, testPNG(t, 64, 64))
	assert.Equal(t, http.StatusGone, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind).Code)
	assert.Equal(t, http.StatusGone, s.do(http.MethodGet, "/foto/"+token, fromHome, nil, "").Code)
}

func TestProfilePhotoTokenExpires(t *testing.T) {
	s := newPhotoServer(t)
	token := s.token(t)
	s.clock = s.clock.Add(photoTokenTTL + time.Second)
	body, kind := photoForm(t, testPNG(t, 64, 64))
	assert.Equal(t, http.StatusGone, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind).Code)
	assert.JSONEq(t, `{"status":"expired"}`, s.do(http.MethodGet, "/api/profile-photos/tokens/"+token, fromHome, nil, "").Body.String())
}

func TestProfilePhotoOnlyFromHomeNetwork(t *testing.T) {
	s := newPhotoServer(t)
	assert.Equal(t, http.StatusForbidden, s.do(http.MethodPost, "/api/profile-photos/tokens", "203.0.113.9:4000", nil, "").Code)
	// Um tunel na mesma maquina chega por 127.0.0.1, mas traz o endereco de fora.
	assert.Equal(t, http.StatusForbidden, s.do(http.MethodPost, "/api/profile-photos/tokens", "127.0.0.1:4000", nil, "", "Cf-Connecting-Ip", "203.0.113.9").Code)
	assert.Equal(t, http.StatusForbidden, s.do(http.MethodPost, "/api/profile-photos/tokens", "127.0.0.1:4000", nil, "", "X-Forwarded-For", "203.0.113.9").Code)
	token := s.token(t)
	body, kind := photoForm(t, testPNG(t, 64, 64))
	assert.Equal(t, http.StatusForbidden, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, "203.0.113.9:4000", body, kind).Code)
	assert.Equal(t, http.StatusForbidden, s.do(http.MethodGet, "/foto/"+token, "203.0.113.9:4000", nil, "").Code)
}

func TestProfilePhotoRejectsNonImagesAndBigFiles(t *testing.T) {
	s := newPhotoServer(t)
	token := s.token(t)
	body, kind := photoForm(t, []byte("<html>not a photo</html>"))
	assert.Equal(t, http.StatusUnsupportedMediaType, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind).Code)
	body, kind = photoForm(t, bytes.Repeat([]byte{0xFF}, photoMaxUpload+1))
	assert.Equal(t, http.StatusRequestEntityTooLarge, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind).Code)
	// Recusado nao gasta o codigo.
	body, kind = photoForm(t, testPNG(t, 64, 64))
	assert.Equal(t, http.StatusOK, s.do(http.MethodPost, "/api/profile-photos/upload/"+token, fromHome, body, kind).Code)
}

func TestProfilePhotoBadNames(t *testing.T) {
	s := newPhotoServer(t)
	assert.Equal(t, http.StatusNotFound, s.do(http.MethodGet, "/profile-photos/..%2Fsecret.jpg", fromHome, nil, "").Code)
	assert.Equal(t, http.StatusNotFound, s.do(http.MethodGet, "/api/profile-photos/tokens/xyz", fromHome, nil, "").Code)
	assert.Equal(t, http.StatusGone, s.do(http.MethodGet, "/foto/xyz", fromHome, nil, "").Code)
}

func TestSquarePhotoFollowsExifOrientation(t *testing.T) {
	// 40x20, metade esquerda vermelha; orientacao 6 = girar 90 graus a direita.
	img := image.NewRGBA(image.Rect(0, 0, 40, 20))
	for y := 0; y < 20; y++ {
		for x := 0; x < 40; x++ {
			c := color.RGBA{0, 0, 255, 255}
			if x < 20 {
				c = color.RGBA{255, 0, 0, 255}
			}
			img.Set(x, y, c)
		}
	}
	rotated := orient(img, 6)
	assert.Equal(t, image.Rect(0, 0, 20, 40), rotated.Bounds())
	r, _, _, _ := rotated.At(10, 5).RGBA()
	assert.Greater(t, r, uint32(0x8000), "the red left half ends up on top")

	var plain bytes.Buffer
	require.NoError(t, jpeg.Encode(&plain, img, nil))
	assert.Equal(t, 1, exifOrientation(plain.Bytes()))
	withExif := append([]byte{0xFF, 0xD8}, exifSegment(6)...)
	withExif = append(withExif, plain.Bytes()[2:]...)
	assert.Equal(t, 6, exifOrientation(withExif))
	out, err := squarePhoto(withExif)
	require.NoError(t, err)
	decoded, err := jpeg.Decode(bytes.NewReader(out))
	require.NoError(t, err)
	assert.Equal(t, image.Rect(0, 0, 20, 20), decoded.Bounds())
}

// exifSegment monta um APP1 minimo com a etiqueta de orientacao.
func exifSegment(orientation uint16) []byte {
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, byte(orientation >> 8), byte(orientation), 0, 0, 0, 0, 0, 0}
	payload := append([]byte("Exif\x00\x00"), tiff...)
	size := len(payload) + 2
	return append([]byte{0xFF, 0xE1, byte(size >> 8), byte(size)}, payload...)
}
