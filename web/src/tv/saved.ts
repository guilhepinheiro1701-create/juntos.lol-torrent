import type { CatalogMeta, MetaDetail, MetaType } from '../catalog/tmdb'

/**
 * O que o app ja sabe do catalogo, guardado na TV: a tela inicial abre cheia,
 * mesmo com a internet lenta ou fora do ar, e a versao nova vem depois.
 *
 * Tudo tem limite, e aqui so ha copias: se faltar espaco, isto sai primeiro.
 * O historico ("Continuar assistindo") mora no mesmo lugar e nao pode faltar.
 */
const ROW = 'ss.tv.row.v1.'
const BRIEFS = 'ss.tv.briefs.v1'
const MAX_METAS = 24
const MAX_TEXT = 320
const MAX_BRIEFS = 120
const SAVE_AFTER_MS = 3_000

export interface SavedRow { at: number; metas: CatalogMeta[] }

/** O que o destaque mostra de um titulo, sem a lista de episodios. */
export type Brief = Pick<MetaDetail, 'background' | 'logo' | 'runtime' | 'imdbRating' | 'genres' | 'description' | 'releaseInfo'>

function drop() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    for (const key of keys) {
      if (key.startsWith(ROW) || key === BRIEFS) localStorage.removeItem(key)
    }
  } catch {}
}

function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { drop() }
}

const rowKey = (type: MetaType, genre?: string) => `${ROW}${type}|${genre ?? ''}`
const short = (text: string | undefined) => (text ?? '').slice(0, MAX_TEXT)

export function readRow(type: MetaType, genre?: string): SavedRow | null {
  try {
    const saved = JSON.parse(localStorage.getItem(rowKey(type, genre)) ?? 'null') as SavedRow | null
    if (!saved || typeof saved.at !== 'number' || !Array.isArray(saved.metas)) return null
    const metas = saved.metas.filter((meta) => meta && typeof meta.id === 'string' && typeof meta.name === 'string' && meta.type === type)
    return metas.length > 0 ? { at: saved.at, metas } : null
  } catch {
    return null
  }
}

export function writeRow(type: MetaType, genre: string | undefined, metas: CatalogMeta[], now = Date.now()): void {
  if (metas.length === 0) return
  write(rowKey(type, genre), {
    at: now,
    metas: metas.slice(0, MAX_METAS).map((meta) => ({ ...meta, ...(meta.description ? { description: short(meta.description) } : {}) })),
  })
}

let briefs: Map<string, Brief> | null = null
let saving = 0

function all(): Map<string, Brief> {
  if (!briefs) {
    try {
      const saved = JSON.parse(localStorage.getItem(BRIEFS) ?? '[]') as Array<[string, Brief]>
      briefs = new Map(saved.filter(([key, brief]) => typeof key === 'string' && brief && Array.isArray(brief.genres)))
    } catch {
      briefs = new Map()
    }
  }
  return briefs
}

export function readBrief(type: MetaType, id: string): Brief | null {
  return all().get(`${type}|${id}`) ?? null
}

/** Guarda o resumo; a gravacao espera, para nao acontecer a cada cartao. */
export function rememberBrief(type: MetaType, id: string, detail: MetaDetail): void {
  const key = `${type}|${id}`
  const known = all()
  known.delete(key)
  known.set(key, {
    background: detail.background, logo: detail.logo, runtime: detail.runtime, imdbRating: detail.imdbRating,
    genres: detail.genres.slice(0, 4), description: short(detail.description), releaseInfo: detail.releaseInfo,
  })
  for (const oldest of known.keys()) {
    if (known.size <= MAX_BRIEFS) break
    known.delete(oldest)
  }
  window.clearTimeout(saving)
  saving = window.setTimeout(() => write(BRIEFS, Array.from(known)), SAVE_AFTER_MS)
}
