import type { CatalogMeta } from '../catalog/tmdb'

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

