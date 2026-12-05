import { useEffect, useRef, useState } from 'react'
import { loadImage, tintOfImage } from './art'
import { coverCrop } from './media'
import { frostLater } from './frost'
import { isLowTier, useFxTier } from './fx'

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
export function Ambient({ src, onTint, frost }: { src?: string; onTint?: (color: string | null) => void; frost?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)
  const onTintRef = useRef(onTint)
  onTintRef.current = onTint
  // No leve a luz e o brilho colorido nem aparecem (tv.css): so o vidro do menu.
  const tier = useFxTier()
  const lite = isLowTier(tier)
  // No legado o menu e solido: nem o vidro pre-renderizado e preciso.
  const legacy = tier === 'legacy'

  useEffect(() => {
    setDrawn(false)
    if (!src || legacy) return
    let live = true
    void loadImage(src).then((image) => {
      if (!live || !image) return
      // O vidro pre-renderizado do menu e dos botoes (frost.ts) sai da mesma arte.
      if (frost) frostLater(image)
      if (lite) return
      const context = ref.current?.getContext('2d')
      if (!context || !image || image.naturalWidth === 0) return
      const crop = coverCrop(image.naturalWidth, image.naturalHeight, W / H)
      context.clearRect(0, 0, W, H)
      context.filter = `blur(${(SCREEN_BLUR * W) / SCREEN_W}px) saturate(1.7)`
      context.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H)
      setDrawn(true)
      onTintRef.current?.(tintOfImage(image))
    })
    return () => { live = false }
  }, [src, frost, lite, legacy])

  return <canvas ref={ref} width={W} height={H} className={`tv-ambient${drawn ? ' is-in' : ''}`} aria-hidden="true" />
}
