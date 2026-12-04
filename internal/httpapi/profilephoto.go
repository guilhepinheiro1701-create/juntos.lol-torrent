package httpapi

// Fotos dos perfis da TV, enviadas pelo celular.
//
// A TV pede um codigo de uso unico e mostra um QR com o endereco
// /foto/<codigo> deste servidor. O celular abre a pagina, escolhe a foto e
// envia; o servidor confere a imagem, recorta o quadrado do meio, reduz para
// 512x512, grava como JPEG novo (sem os dados da camera) e marca o codigo como
// usado. A TV, que pergunta pelo codigo de tempos em tempos, recebe o
// endereco da foto e atualiza sozinha.
//
// So funciona na rede de casa: o pedido precisa vir direto de um endereco
// local (sem passar por proxy ou tunel), o codigo vale 10 minutos e uma vez.

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	_ "image/gif" // decoders aceitos no envio
	_ "image/png"

	"github.com/gin-gonic/gin"
)

const (
	photoTokenTTL    = 10 * time.Minute
	photoMaxTokens   = 32
	photoMaxUpload   = 12 << 20
	photoMaxPixels   = 50_000_000
	photoSide        = 512
	photoJPEGQuality = 86
)

var (
	photoTokenPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)
	photoFilePattern  = regexp.MustCompile(`^[a-f0-9]{32}\.jpg$`)
)

type photoToken struct {
	expires time.Time
	used    bool
	photo   string
}

type ProfilePhotos struct {
	dir string
	now func() time.Time

	mu     sync.Mutex
	tokens map[string]*photoToken
}

func NewProfilePhotos(dir string) *ProfilePhotos {
	return &ProfilePhotos{dir: dir, now: time.Now, tokens: map[string]*photoToken{}}
}

// Register poe as rotas: as da TV e do celular em /api, a pagina do celular
// em /foto e as fotos prontas em /profile-photos.
func (p *ProfilePhotos) Register(r *gin.Engine) {
	local := r.Group("", onlyLocal)
	local.POST("/api/profile-photos/tokens", p.newToken)
	local.GET("/api/profile-photos/tokens/:token", p.tokenStatus)
	local.POST("/api/profile-photos/upload/:token", p.upload)
	local.GET("/foto/:token", p.page)
	r.GET("/profile-photos/:file", p.serve)
}

// onlyLocal recusa quem nao esta na rede de casa. Pedido que passou por
// proxy ou tunel (que pode estar na mesma maquina) traz um desses cabecalhos.
func onlyLocal(c *gin.Context) {
	for _, header := range []string{"X-Forwarded-For", "Forwarded", "X-Real-Ip", "Cf-Connecting-Ip", "True-Client-Ip"} {
		if c.GetHeader(header) != "" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "local_only"})
			return
		}
	}
	host, _, err := net.SplitHostPort(c.Request.RemoteAddr)
	ip := net.ParseIP(host)
	if err != nil || ip == nil || !(ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()) {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "local_only"})
		return
	}
	c.Next()
}

func randomHex() (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func (p *ProfilePhotos) sweep() {
	now := p.now()
	for key, token := range p.tokens {
		// O codigo usado fica mais um pouco, para a TV ainda saber da foto.
		if now.After(token.expires.Add(photoTokenTTL)) {
			delete(p.tokens, key)
		}
	}
}

func (p *ProfilePhotos) newToken(c *gin.Context) {
	token, err := randomHex()
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	p.mu.Lock()
	p.sweep()
	if len(p.tokens) >= photoMaxTokens {
		p.mu.Unlock()
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too_many_tokens"})
		return
	}
	expires := p.now().Add(photoTokenTTL)
	p.tokens[token] = &photoToken{expires: expires}
	p.mu.Unlock()
	c.JSON(http.StatusOK, gin.H{"token": token, "expiresAt": expires.UnixMilli(), "path": "/foto/" + token})
}

// lookup devolve uma copia do codigo e se ele ainda serve para enviar.
func (p *ProfilePhotos) lookup(token string) (photoToken, bool, bool) {
	if !photoTokenPattern.MatchString(token) {
		return photoToken{}, false, false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	found, ok := p.tokens[token]
	if !ok {
		return photoToken{}, false, false
	}
	return *found, true, !found.used && p.now().Before(found.expires)
}

func (p *ProfilePhotos) tokenStatus(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	token, known, open := p.lookup(c.Param("token"))
	switch {
	case !known:
		c.JSON(http.StatusNotFound, gin.H{"status": "unknown"})
	case token.used:
		c.JSON(http.StatusOK, gin.H{"status": "done", "photo": "/profile-photos/" + token.photo})
	case !open:
		c.JSON(http.StatusOK, gin.H{"status": "expired"})
	default:
		c.JSON(http.StatusOK, gin.H{"status": "waiting"})
	}
}

func (p *ProfilePhotos) page(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	_, _, open := p.lookup(c.Param("token"))
	c.Header("Content-Type", "text/html; charset=utf-8")
	if !open {
		c.String(http.StatusGone, photoPageClosed)
		return
	}
	c.String(http.StatusOK, photoPage)
}

var errPhotoNotImage = errors.New("not an image")

func (p *ProfilePhotos) upload(c *gin.Context) {
	tokenID := c.Param("token")
	if _, _, open := p.lookup(tokenID); !open {
		c.JSON(http.StatusGone, gin.H{"error": "token_closed"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, photoMaxUpload)
	file, _, err := c.Request.FormFile("photo")
	if err != nil {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "too_big_or_missing"})
		return
	}
	defer func() { _ = file.Close() }()
	raw, err := io.ReadAll(file)
	if err != nil {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "too_big"})
		return
	}
	out, err := squarePhoto(raw)
	if err != nil {
		c.JSON(http.StatusUnsupportedMediaType, gin.H{"error": "not_an_image"})
		return
	}
	name, err := randomHex()
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	name += ".jpg"

	// O codigo e gasto antes de gravar: dois envios juntos nao passam os dois.
	p.mu.Lock()
	token, ok := p.tokens[tokenID]
	if !ok || token.used || !p.now().Before(token.expires) {
		p.mu.Unlock()
		c.JSON(http.StatusGone, gin.H{"error": "token_closed"})
		return
	}
	token.used = true
	p.mu.Unlock()

	if err := writeAtomic(p.dir, name, out); err != nil {
		p.mu.Lock()
		token.used = false
		p.mu.Unlock()
		c.Status(http.StatusInternalServerError)
		return
	}
	p.mu.Lock()
	token.photo = name
	p.mu.Unlock()
	c.JSON(http.StatusOK, gin.H{"photo": "/profile-photos/" + name})
}

func (p *ProfilePhotos) serve(c *gin.Context) {
	file := c.Param("file")
	if !photoFilePattern.MatchString(file) {
		c.Status(http.StatusNotFound)
		return
	}
	name := filepath.Join(p.dir, file)
	if _, err := os.Stat(name); err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	// Cada foto nova tem um nome novo.
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.File(name)
}

func writeAtomic(dir, name string, data []byte) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	temp, err := os.CreateTemp(dir, ".photo-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(temp.Name()) }()
	_, err = temp.Write(data)
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(temp.Name(), filepath.Join(dir, name))
}

// squarePhoto confere que e uma imagem (JPEG, PNG ou GIF), endireita a foto
// do celular (orientacao do EXIF), recorta o quadrado do meio e reduz para
// photoSide. O JPEG novo nao leva nada do arquivo original alem dos pixels.
func squarePhoto(raw []byte) ([]byte, error) {
	config, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width*config.Height > photoMaxPixels {
		return nil, errPhotoNotImage
	}
	source, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, errPhotoNotImage
	}
	oriented := orient(source, exifOrientation(raw))
	bounds := oriented.Bounds()
	side := min(bounds.Dx(), bounds.Dy())
	crop := image.Rect(0, 0, side, side).Add(image.Pt(bounds.Min.X+(bounds.Dx()-side)/2, bounds.Min.Y+(bounds.Dy()-side)/2))
	target := min(photoSide, side)
	square := shrink(oriented, crop, target)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, square, &jpeg.Options{Quality: photoJPEGQuality}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// shrink reduz o recorte para side x side pela media de cada bloco (sem
// serrilhado, que o redimensionamento ponto a ponto deixaria).
func shrink(source image.Image, crop image.Rectangle, side int) *image.RGBA {
	out := image.NewRGBA(image.Rect(0, 0, side, side))
	scale := float64(crop.Dx()) / float64(side)
	for y := 0; y < side; y++ {
		y0 := crop.Min.Y + int(float64(y)*scale)
		y1 := max(y0+1, crop.Min.Y+int(float64(y+1)*scale))
		for x := 0; x < side; x++ {
			x0 := crop.Min.X + int(float64(x)*scale)
			x1 := max(x0+1, crop.Min.X+int(float64(x+1)*scale))
			var r, g, b, n uint64
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					cr, cg, cb, ca := source.At(sx, sy).RGBA()
					// Transparente vira fundo escuro, como na TV.
					r += uint64(cr) * uint64(ca) / 0xffff
					g += uint64(cg) * uint64(ca) / 0xffff
					b += uint64(cb) * uint64(ca) / 0xffff
					n++
				}
			}
			out.SetRGBA(x, y, color.RGBA{uint8(r / n >> 8), uint8(g / n >> 8), uint8(b / n >> 8), 0xff})
		}
	}
	return out
}

// orient aplica a orientacao do EXIF (1 a 8): a camera grava a foto deitada
// e so anota como mostrar.
func orient(source image.Image, orientation int) image.Image {
	if orientation < 2 || orientation > 8 {
		return source
	}
	b := source.Bounds()
	w, h := b.Dx(), b.Dy()
	if orientation >= 5 {
		w, h = h, w
	}
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			var dx, dy int
			switch orientation {
			case 2:
				dx, dy = b.Dx()-1-x, y
			case 3:
				dx, dy = b.Dx()-1-x, b.Dy()-1-y
			case 4:
				dx, dy = x, b.Dy()-1-y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = b.Dy()-1-y, x
			case 7:
				dx, dy = b.Dy()-1-y, b.Dx()-1-x
			case 8:
				dx, dy = y, b.Dx()-1-x
			}
			out.Set(dx, dy, source.At(b.Min.X+x, b.Min.Y+y))
		}
	}
	return out
}

// exifOrientation le a etiqueta 0x0112 do bloco EXIF de um JPEG; 1 quando
// nao ha (ou nao e JPEG).
func exifOrientation(raw []byte) int {
	if len(raw) < 4 || raw[0] != 0xFF || raw[1] != 0xD8 {
		return 1
	}
	at := 2
	for at+4 <= len(raw) && raw[at] == 0xFF {
		marker := raw[at+1]
		size := int(binary.BigEndian.Uint16(raw[at+2:]))
		if size < 2 || at+2+size > len(raw) {
			return 1
		}
		segment := raw[at+4 : at+2+size]
		if marker == 0xE1 && len(segment) > 14 && string(segment[:6]) == "Exif\x00\x00" {
			return tiffOrientation(segment[6:])
		}
		if marker == 0xDA {
			return 1
		}
		at += 2 + size
	}
	return 1
}

func tiffOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 1
	}
	ifd := int(order.Uint32(tiff[4:]))
	if ifd+2 > len(tiff) {
		return 1
	}
	count := int(order.Uint16(tiff[ifd:]))
	for i := 0; i < count; i++ {
		entry := ifd + 2 + i*12
		if entry+12 > len(tiff) {
			return 1
		}
		if order.Uint16(tiff[entry:]) == 0x0112 {
			return int(order.Uint16(tiff[entry+8:]))
		}
	}
	return 1
}

const photoPageClosed = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>juntos</title>
<style>body{margin:0;font:18px system-ui,sans-serif;background:#0d0f14;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}</style></head>
<body><p>Este código já foi usado ou expirou.<br>Peça um novo QR na TV.</p></body></html>`

// A pagina do celular. Reduz a foto no proprio celular antes de enviar (menos
// dados na rede, e o navegador ja endireita a foto); o servidor confere e
// reduz de novo de qualquer jeito.
const photoPage = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Foto do perfil · juntos</title>
<style>
*{box-sizing:border-box}body{margin:0;font:17px system-ui,-apple-system,sans-serif;background:#0d0f14;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}
main{width:100%;max-width:380px;text-align:center}h1{font-size:24px;margin:0 0 6px}p{color:#aab;margin:0 0 22px;line-height:1.4}
.pic{width:220px;height:220px;border-radius:50%;margin:0 auto 22px;background:#1c2030 center/cover no-repeat;border:3px solid #2c3246}
label,button{display:block;width:100%;padding:16px;border-radius:14px;border:0;font:600 17px system-ui,sans-serif;margin-bottom:12px;cursor:pointer}
label{background:#262b3b;color:#fff}button{background:#fff;color:#000}button:disabled{opacity:.4}input{display:none}#msg{min-height:24px;color:#9ad}
</style></head><body><main>
<h1>Foto do perfil</h1><p>Escolha uma foto. Ela aparece na TV assim que for enviada.</p>
<div class="pic" id="pic"></div>
<label for="file">Escolher foto</label><input id="file" type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif">
<button id="send" disabled>Enviar para a TV</button><div id="msg"></div>
</main><script>
var token=location.pathname.split('/').pop(),blob=null,msg=document.getElementById('msg'),send=document.getElementById('send'),pic=document.getElementById('pic');
document.getElementById('file').onchange=function(e){var f=e.target.files&&e.target.files[0];if(!f)return;msg.textContent='Preparando...';blob=null;send.disabled=true;
var url=URL.createObjectURL(f),img=new Image();img.onload=function(){var s=Math.min(img.naturalWidth,img.naturalHeight),side=Math.min(1024,s),c=document.createElement('canvas');c.width=side;c.height=side;
c.getContext('2d').drawImage(img,(img.naturalWidth-s)/2,(img.naturalHeight-s)/2,s,s,0,0,side,side);c.toBlob(function(b){blob=b;pic.style.backgroundImage='url('+c.toDataURL('image/jpeg',0.8)+')';send.disabled=false;msg.textContent='';URL.revokeObjectURL(url)},'image/jpeg',0.9)};
img.onerror=function(){if(f.size<=12*1024*1024){blob=f;send.disabled=false;msg.textContent='Pronta para enviar.'}else{msg.textContent='Foto grande demais.'}};img.src=url};
send.onclick=function(){if(!blob)return;send.disabled=true;msg.textContent='Enviando...';var form=new FormData();form.append('photo',blob,'foto.jpg');
fetch('/api/profile-photos/upload/'+token,{method:'POST',body:form}).then(function(r){if(r.ok){msg.textContent='Pronto! Olhe a TV.';return}
msg.textContent=r.status===410?'Este código já foi usado ou expirou. Peça outro na TV.':r.status===415?'Esse arquivo não é uma foto que dá para usar.':r.status===413?'Foto grande demais.':'Não deu certo. Tente de novo.';send.disabled=r.status===410}).catch(function(){msg.textContent='Sem conexão com o servidor.';send.disabled=false})};
</script></body></html>`
