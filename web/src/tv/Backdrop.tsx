import { useEffect, useState } from 'react'
import { loadImage } from './art'

/** Quanto dura a troca (tv-backdrop-in, no CSS), com folga. */
const FADE_MS = 300
/** Depois disto, a arte anterior sai: ela ja nao combina com o texto novo. */
const STALE_MS = 900

/**
 * O fundo grande. A arte seguinte so entra inteira, por cima da anterior, que
 * sai quando ja esta coberta: entre um titulo e outro a tela nunca fica vazia
 * (so quando a imagem demora ou nao existe).
 */
export function Backdrop({ src, className }: { src?: string; className: string }) {
  const [shown, setShown] = useState<string[]>([])

  useEffect(() => {
    if (!src) { setShown([]); return }
    let live = true
    const late = window.setTimeout(() => { if (live) setShown((now) => (now[now.length - 1] === src ? now : [])) }, STALE_MS)
    // So a arte que vai aparecer e decodificada, e antes de entrar na tela.
    void loadImage(src).then((image) => (image ? image.decode().then(() => image, () => null) : null)).then((image) => {
      window.clearTimeout(late)
      if (!live) return
      // `image.src` ja e o endereco que funcionou (servidor ou internet).
      setShown((now) => (image ? [...now.filter((url) => url !== image.src).slice(-1), image.src] : []))
    })
    return () => { live = false; window.clearTimeout(late) }
  }, [src])

  useEffect(() => {
    if (shown.length < 2) return
    const timer = window.setTimeout(() => setShown((now) => now.slice(-1)), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [shown])

  return (
    <div className={className}>
      {shown.map((url) => <img key={url} className="tv-backdrop" src={url} alt="" decoding="async" />)}
    </div>
  )
}
