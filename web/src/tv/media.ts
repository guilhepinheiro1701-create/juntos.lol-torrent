import type { CatalogMeta } from '../catalog/tmdb'
import { formatClock, type RecentEntry } from '../recents'
import { sized } from './art'

/** "restam 23 min", ou o ponto em que parou quando a duracao e desconhecida. */
export function remainingLabel(entry: Pick<RecentEntry, 'positionMs' | 'durationMs'>): string {
  if (entry.durationMs > entry.positionMs) {
    const minutes = Math.max(1, Math.round((entry.durationMs - entry.positionMs) / 60_000))
    return minutes >= 60 ? `restam ${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}` : `restam ${minutes} min`
  }
  return formatClock(entry.positionMs)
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


/** O item do historico como um cartao do catalogo. */
export function entryMeta(entry: RecentEntry): CatalogMeta {
  return { id: entry.catalogId, type: entry.type, name: entry.name, poster: entry.poster, background: entry.background, releaseInfo: '' }
}

/** A arte grande que o destaque, os detalhes e a abertura usam. */
export function backdropOf(meta: Pick<CatalogMeta, 'background' | 'poster'>): string | undefined {
  return sized(meta.background, 'w1280') || sized(meta.poster, 'w780')
}

/** O que o destaque precisa saber de um cartao sem passar pelo React. */
export function cardData(meta: CatalogMeta) {
  return { 'data-title': `${meta.type}:${meta.id}`, 'data-art': backdropOf(meta) }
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
