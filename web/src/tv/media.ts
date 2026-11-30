import type { CatalogMeta } from '../catalog/tmdb'
import { formatClock, type RecentEntry } from '../recents'

/** "restam 23 min", ou o ponto em que parou quando a duracao e desconhecida. */
export function remainingLabel(entry: Pick<RecentEntry, 'positionMs' | 'durationMs'>): string {
  if (entry.durationMs > entry.positionMs) {
    const minutes = Math.max(1, Math.round((entry.durationMs - entry.positionMs) / 60_000))
    return minutes >= 60 ? `restam ${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}` : `restam ${minutes} min`
  }
  return formatClock(entry.positionMs)
}


/**
 * O tamanho que a TV precisa de cada imagem do TMDB. O catalogo manda fundos
 * em "original" (ate 4K): decodificar isso a cada foco era o que travava.
 */
export function sized(url: string | undefined, size: 'w185' | 'w342' | 'w500' | 'w780' | 'w1280'): string | undefined {
  if (!url) return url
  return url.replace(/(image\.tmdb\.org\/t\/p\/)(original|w\d+)\//, `$1${size}/`)
}

/**
 * O titulo em foco, fora do React das fileiras: focar um cartao so redesenha
 * o destaque do topo, nao as centenas de cartoes da tela.
 */
let heroMeta: CatalogMeta | null = null
const heroListeners = new Set<() => void>()
export const hero = {
  get: () => heroMeta,
  set(meta: CatalogMeta) {
    if (heroMeta && heroMeta.id === meta.id && heroMeta.type === meta.type) return
    heroMeta = meta
    heroListeners.forEach((listener) => listener())
  },
  subscribe(listener: () => void) {
    heroListeners.add(listener)
    return () => { heroListeners.delete(listener) }
  },
}


/** A arte pequena (barata de desfocar) que tinge o fundo com as cores do titulo. */
export function ambientOf(meta: Pick<CatalogMeta, 'background' | 'poster'>): string | undefined {
  return sized(meta.background, 'w185') || sized(meta.poster, 'w185')
}

/** O recorte que `object-fit: cover` faria, em coordenadas da imagem. */
export function coverCrop(width: number, height: number, ratio: number): { x: number; y: number; w: number; h: number } {
  if (width / height > ratio) {
    const w = height * ratio
    return { x: (width - w) / 2, y: 0, w, h: height }
  }
  const h = width / ratio
  return { x: 0, y: (height - h) / 2, w: width, h }
}
