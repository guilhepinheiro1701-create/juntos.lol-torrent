import { useEffect, useRef, useState } from 'react'
import { catalog, HOME_ROWS } from './data'
import { sized } from './art'
import { backdropOf } from './media'
import { readProfiles } from './profiles'
import { fxTier } from './fx'

/** A abertura fica ao menos isto (a marca aparece) e no maximo aquilo. */
const MIN_MS = 1400
const MAX_MS = 7000
/** Recarregando sozinha (versao nova), a TV ja tem quase tudo: so o essencial. */
const FAST_MAX_MS = 2500

/** Baixa uma imagem para o cache do navegador; resolve de qualquer jeito. */
function warm(url: string | undefined): Promise<void> {
  if (!url) return Promise.resolve()
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve()
    image.onerror = () => resolve()
    image.src = url
  })
}

/**
 * O que a primeira tela vai mostrar: as primeiras fileiras do inicio (que
 * ficam guardadas para a tela as desenhar de uma vez), as artes do destaque,
 * as capas que aparecem sem rolar e as fotos dos perfis.
 */
function preload(onProgress: (done: number, total: number) => void): Promise<void> {
  let done = 0
  let total = 0
  const track = <T,>(work: Promise<T>): Promise<T> => {
    total += 1
    onProgress(done, total)
    return work.finally(() => { done += 1; onProgress(done, total) })
  }
  const legacy = fxTier() === 'legacy'
  const photos = readProfiles().profiles.map((p) => track(warm(p.photo)))
  // As primeiras fileiras diferentes (o Top 10 e "Em alta" saem da mesma lista).
  const lists = HOME_ROWS.filter((row, i) => HOME_ROWS.findIndex((other) => other.type === row.type && other.genre === row.genre) === i).slice(0, 5)
  const rows = lists.map((row) => track(catalog(row.type, row.genre).catch(() => [])))
  const images = rows.map((list, index) => list.then((metas) => Promise.all([
    // O destaque comeca pelo primeiro titulo da primeira fileira.
    ...(index === 0 ? metas.slice(0, legacy ? 1 : 2).map((meta) => track(warm(backdropOf(meta)))) : []),
    // No legado, so as capas das duas primeiras fileiras (a TV tem pouca memoria).
    ...metas.slice(0, legacy ? (index < 2 ? 6 : 0) : index < 2 ? 7 : 5).map((meta) => track(warm(sized(meta.poster, 'w342')))),
  ])))
  return Promise.all([...photos, ...images]).then(() => undefined)
}

/**
 * Abertura: a marca, uma barra que anda de verdade (o que ja chegou do que
 * foi pedido) e, por tras, o catalogo e as capas sendo baixados. Quem vem
 * depois (perfis, inicio) ja encontra tudo pronto.
 */
export function Boot({ fast, onReady }: { fast: boolean; onReady: () => void }) {
  const [progress, setProgress] = useState(0)
  const ready = useRef(onReady)
  ready.current = onReady
  useEffect(() => {
    let finished = false
    const started = performance.now()
    const finish = () => {
      if (finished) return
      finished = true
      setProgress(1)
      // A barra cheia aparece por um instante antes de a tela trocar.
      window.setTimeout(() => ready.current(), 180)
    }
    const limit = window.setTimeout(finish, fast ? FAST_MAX_MS : MAX_MS)
    void preload((done, total) => setProgress((now) => Math.max(now, total ? (done / total) * 0.98 : 0))).then(() => {
      window.setTimeout(finish, Math.max(0, (fast ? 0 : MIN_MS) - (performance.now() - started)))
    })
    return () => { finished = true; window.clearTimeout(limit) }
  }, [fast])
  return (
    <div className="tv-boot" data-layer-top>
      <div className="tv-boot-brand">juntos</div>
      <div className="tv-boot-bar"><span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} /></div>
      <p className="tv-boot-text">Carregando o catálogo…</p>
    </div>
  )
}
