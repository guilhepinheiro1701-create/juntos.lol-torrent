import { catalogPath, fetchCatalog, fetchMeta, genreFromLabel, parseCatalogMetas, type CatalogMeta, type MetaDetail, type MetaType } from '../catalog/tmdb'
import { readRow, rememberBrief, writeRow } from './saved'

/** Pedidos ao catalogo guardados enquanto o app esta aberto: voltar a uma tela nao busca tudo de novo. */
const catalogs = new Map<string, Promise<CatalogMeta[]>>()
const metas = new Map<string, Promise<MetaDetail | null>>()

/** Uma fileira guardada ha menos que isto nem e pedida de novo. */
const FRESH_MS = 60 * 60_000

/**
 * As listas chegam com uns 200 KB cada: ler todas juntas prende a pagina da
 * TV. Poucas por vez, na ordem pedida, e as do topo chegam primeiro.
 */
const PARALLEL = 3
let running = 0
const queue: Array<() => void> = []
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      running += 1
      work().then(resolve, reject).finally(() => {
        running -= 1
        queue.shift()?.()
      })
    }
    if (running < PARALLEL) start()
    else queue.push(start)
  })
}

/** O que mostrar ja (a fileira guardada), e se ainda vale pedir a nova. */
export function savedCatalog(type: MetaType, genre?: string): { metas: CatalogMeta[]; fresh: boolean } | null {
  const row = readRow(type, genre)
  return row ? { metas: row.metas, fresh: Math.abs(Date.now() - row.at) < FRESH_MS } : null
}

export function catalog(type: MetaType, genre?: string): Promise<CatalogMeta[]> {
  const key = `${type}|${genre ?? ''}`
  let pending = catalogs.get(key)
  if (!pending) {
    pending = inTurn(() => fetchCatalog(type, genre))
      .then((metas) => { writeRow(type, genre, metas); return metas })
      .catch((error: unknown) => { catalogs.delete(key); throw error })
    catalogs.set(key, pending)
  }
  return pending
}

export function meta(type: MetaType, id: string): Promise<MetaDetail | null> {
  const key = `${type}|${id}`
  let pending = metas.get(key)
  if (!pending) {
    pending = fetchMeta(type, id)
      .then((detail) => { if (detail) rememberBrief(type, id, detail); return detail })
      .catch(() => { metas.delete(key); return null })
    metas.set(key, pending)
  }
  return pending
}

export interface RowDef {
  key: string
  title: string
  type: MetaType
  genre?: string
  /** Os titulos de uma produtora (internal/httpapi/studios.go), deste tipo. */
  studio?: string
  top10?: boolean
  /** Pula os primeiros (que ja estao no Top 10). */
  skip?: number
  /** Fora da fileira (`${type}:${id}`): o que o perfil ja viu, nas recomendacoes. */
  exclude?: string[]
}

const studios = new Map<string, Promise<CatalogMeta[]>>()

/** Os titulos de uma produtora, montados e guardados pelo servidor. */
export function studioCatalog(id: string): Promise<CatalogMeta[]> {
  let pending = studios.get(id)
  if (!pending) {
    pending = inTurn(() => fetch(`/api/studios/${encodeURIComponent(id)}`).then((response) => {
      if (!response.ok) throw new Error(`studio ${response.status}`)
      return response.json() as Promise<unknown>
    })).then((payload) => parseCatalogMetas(payload))
      .catch((error: unknown) => { studios.delete(id); throw error })
    studios.set(id, pending)
  }
  return pending
}

/** O que a fileira mostra: da produtora ou do catalogo, sem o que ficou de fora. */
export function rowCatalog(row: RowDef): Promise<CatalogMeta[]> {
  const source = row.studio
    ? studioCatalog(row.studio).then((metas) => metas.filter((meta) => meta.type === row.type))
    : catalog(row.type, row.genre)
  if (!row.exclude?.length) return source
  const out = new Set(row.exclude)
  return source.then((metas) => metas.filter((meta) => !out.has(`${meta.type}:${meta.id}`)))
}

/** As produtoras com cartao no inicio (a ordem e a do servidor). */
export interface Studio { id: string; name: string; logo?: string }

export interface Banner { name: string; poster: string; background: string }
const banners = new Map<string, Promise<Banner[]>>()

/** As artes dos primeiros titulos de um genero (o servidor manda so isso). */
export function categoryArt(category: Category): Promise<Banner[]> {
  const type = category.movie ? 'movie' : 'series'
  const genre = category.movie ?? category.series
  let pending = banners.get(category.key)
  if (!pending) {
    pending = inTurn(() => fetch(`/api/catalog-art${catalogPath(type, genre)}`).then((response) => {
      if (!response.ok) throw new Error(`art ${response.status}`)
      return response.json() as Promise<{ art?: Banner[] }>
    })).then((got) => (Array.isArray(got.art) ? got.art : []))
      .catch(() => { banners.delete(category.key); return [] })
    banners.set(category.key, pending)
  }
  return pending
}
let studioList: Promise<Studio[]> | null = null
export function studiosList(): Promise<Studio[]> {
  if (!studioList) {
    studioList = fetch('/api/studios').then((response) => {
      if (!response.ok) throw new Error(`studios ${response.status}`)
      return response.json() as Promise<Studio[]>
    }).then((list) => (Array.isArray(list) ? list.filter((s) => typeof s?.id === 'string' && typeof s?.name === 'string') : []))
      .catch(() => { studioList = null; return [] })
  }
  return studioList
}

/**
 * As categorias do inicio (como as das lojas de video): cada uma abre uma
 * pagina com os filmes e as series daquele genero. Nem todo genero existe
 * para series no catalogo (la "Acao" e "Acao e aventura", por exemplo).
 */
export interface Category { key: string; label: string; movie?: string; series?: string; colors: [string, string] }
export const CATEGORIES: Category[] = [
  { key: 'action', label: 'Ação', movie: 'Action', colors: ['#ff512f', '#dd2476'] },
  { key: 'comedy', label: 'Comédia', movie: 'Comedy', series: 'Comedy', colors: ['#f7b733', '#fc4a1a'] },
  { key: 'crime', label: 'Policial', movie: 'Crime', series: 'Crime', colors: ['#3a6073', '#16222a'] },
  { key: 'thriller', label: 'Suspense', movie: 'Thriller', colors: ['#41295a', '#2f0743'] },
  { key: 'horror', label: 'Terror', movie: 'Horror', colors: ['#870000', '#190a05'] },
  { key: 'scifi', label: 'Ficção científica', movie: 'Science Fiction', colors: ['#1cb5e0', '#000851'] },
  { key: 'animation', label: 'Animação', movie: 'Animation', series: 'Animation', colors: ['#11998e', '#38ef7d'] },
  { key: 'family', label: 'Família', movie: 'Family', series: 'Family', colors: ['#56ab2f', '#a8e063'] },
  { key: 'romance', label: 'Romance', movie: 'Romance', colors: ['#ee9ca7', '#d6457a'] },
  { key: 'drama', label: 'Drama', movie: 'Drama', series: 'Drama', colors: ['#614385', '#516395'] },
  { key: 'mystery', label: 'Mistério', movie: 'Mystery', series: 'Mystery', colors: ['#232526', '#5b5f66'] },
  { key: 'adventure', label: 'Aventura', movie: 'Adventure', colors: ['#f2994a', '#a8541b'] },
  { key: 'fantasy', label: 'Fantasia', movie: 'Fantasy', colors: ['#8e2de2', '#4a00e0'] },
  { key: 'doc', label: 'Documentários', movie: 'Documentary', series: 'Documentary', colors: ['#0f2027', '#2c5364'] },
  { key: 'war', label: 'Guerra', movie: 'War', colors: ['#3e5151', '#9a8f6a'] },
  { key: 'western', label: 'Faroeste', movie: 'Western', colors: ['#b2492f', '#5e2612'] },
]

export function categoryRows(category: Category): RowDef[] {
  const rows: RowDef[] = []
  if (category.movie) rows.push({ key: `c-${category.key}-m`, title: `Filmes: ${category.label.toLowerCase()}`, type: 'movie', genre: category.movie })
  if (category.series) rows.push({ key: `c-${category.key}-s`, title: `Séries: ${category.label.toLowerCase()}`, type: 'series', genre: category.series })
  return rows
}

export function studioRows(studio: Studio): RowDef[] {
  return [
    { key: `st-${studio.id}-m`, title: `Filmes · ${studio.name}`, type: 'movie', studio: studio.id },
    { key: `st-${studio.id}-s`, title: `Séries · ${studio.name}`, type: 'series', studio: studio.id },
  ]
}

export const HOME_ROWS: RowDef[] = [
  { key: 'top-movies', title: 'Top 10 filmes hoje', type: 'movie', top10: true },
  { key: 'top-series', title: 'Top 10 séries hoje', type: 'series', top10: true },
  { key: 'pop-movies', title: 'Filmes em alta', type: 'movie', skip: 10 },
  { key: 'pop-series', title: 'Séries em alta', type: 'series', skip: 10 },
  { key: 'action', title: 'Ação e adrenalina', type: 'movie', genre: 'Action' },
  { key: 'comedy', title: 'Para dar risada', type: 'movie', genre: 'Comedy' },
  { key: 'animation', title: 'Animações', type: 'series', genre: 'Animation' },
  { key: 'family', title: 'Para ver em família', type: 'movie', genre: 'Family' },
  { key: 'crime', title: 'Séries de crime', type: 'series', genre: 'Crime' },
  { key: 'scifi', title: 'Ficção científica', type: 'movie', genre: 'Science Fiction' },
  { key: 'horror', title: 'Terror', type: 'movie', genre: 'Horror' },
  { key: 'drama', title: 'Dramas', type: 'series', genre: 'Drama' },
]

export const MOVIE_ROWS: RowDef[] = [
  { key: 'm-pop', title: 'Populares', type: 'movie' },
  { key: 'm-action', title: 'Ação', type: 'movie', genre: 'Action' },
  { key: 'm-adventure', title: 'Aventura', type: 'movie', genre: 'Adventure' },
  { key: 'm-comedy', title: 'Comédia', type: 'movie', genre: 'Comedy' },
  { key: 'm-animation', title: 'Animação', type: 'movie', genre: 'Animation' },
  { key: 'm-family', title: 'Família', type: 'movie', genre: 'Family' },
  { key: 'm-scifi', title: 'Ficção científica', type: 'movie', genre: 'Science Fiction' },
  { key: 'm-thriller', title: 'Suspense', type: 'movie', genre: 'Thriller' },
  { key: 'm-horror', title: 'Terror', type: 'movie', genre: 'Horror' },
  { key: 'm-romance', title: 'Romance', type: 'movie', genre: 'Romance' },
  { key: 'm-drama', title: 'Drama', type: 'movie', genre: 'Drama' },
  { key: 'm-doc', title: 'Documentários', type: 'movie', genre: 'Documentary' },
]

export const SERIES_ROWS: RowDef[] = [
  { key: 's-pop', title: 'Populares', type: 'series' },
  { key: 's-drama', title: 'Drama', type: 'series', genre: 'Drama' },
  { key: 's-comedy', title: 'Comédia', type: 'series', genre: 'Comedy' },
  { key: 's-crime', title: 'Crime', type: 'series', genre: 'Crime' },
  { key: 's-animation', title: 'Animação', type: 'series', genre: 'Animation' },
  { key: 's-mystery', title: 'Mistério', type: 'series', genre: 'Mystery' },
  { key: 's-family', title: 'Família', type: 'series', genre: 'Family' },
  { key: 's-doc', title: 'Documentários', type: 'series', genre: 'Documentary' },
]

/** O que alimenta as recomendacoes de um perfil: o que ele viu e marcou. */
export interface Taste { type: MetaType; id: string; name: string; watched: boolean }

/**
 * "Porque voce assistiu...": ate duas fileiras, cada uma do genero de um
 * titulo que o perfil viu (ou pos na lista), sem o que ele ja viu. Cada
 * perfil tem o proprio historico, entao cada um ve as suas.
 */
export function tasteRows(tastes: Taste[], genresOf: (type: MetaType, id: string) => string[] | undefined): RowDef[] {
  const seen = tastes.map((t) => `${t.type}:${t.id}`)
  const rows: RowDef[] = []
  const used = new Set<string>()
  for (const taste of tastes) {
    if (rows.length >= 2) break
    const genre = (genresOf(taste.type, taste.id) ?? []).map(genreFromLabel).find((g): g is string => Boolean(g) && !used.has(`${taste.type}|${g}`))
    if (!genre) continue
    used.add(`${taste.type}|${genre}`)
    rows.push({
      key: `taste-${taste.type}-${taste.id}`,
      title: taste.watched ? `Porque você assistiu ${taste.name}` : `Parecidos com ${taste.name}`,
      type: taste.type,
      genre,
      exclude: seen,
    })
  }
  return rows
}
