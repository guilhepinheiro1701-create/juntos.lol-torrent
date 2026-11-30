import { useEffect, useRef, useState } from 'react'
import { coverCrop } from './media'

/** A area da luz ambiente na tela (120% de 1920x1080) e o desfoque nela. */
const SCREEN_W = 2304
const SCREEN_BLUR = 80
/** O desenho: pequeno, porque desfocado nao ha detalhe a perder. */
const W = 192
const H = 108

/**
 * Luz ambiente: a arte do titulo, muito desfocada, tingindo a tela toda.
 *
 * O desfoque e feito uma vez, num canvas pequeno, e a GPU so o amplia. Com
 * `filter: blur(80px)` no CSS, cada cartao que mudava de foco mandava refazer
 * o desfoque da tela inteira: era a maior parte do trabalho de desenho da
 * navegacao (com as outras mudancas junto, caiu de 3 a 8 vezes).
 */
export function Ambient({ src }: { src?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    setDrawn(false)
    if (!src) return
    let live = true
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      const context = live ? ref.current?.getContext('2d') : null
      if (!context || image.naturalWidth === 0) return
      const crop = coverCrop(image.naturalWidth, image.naturalHeight, W / H)
      context.clearRect(0, 0, W, H)
      context.filter = `blur(${(SCREEN_BLUR * W) / SCREEN_W}px) saturate(1.7)`
      context.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H)
      setDrawn(true)
    }
    image.src = src
    return () => { live = false; image.onload = null }
  }, [src])

  return <canvas ref={ref} width={W} height={H} className={`tv-ambient${drawn ? ' is-in' : ''}`} aria-hidden="true" />
}
