// The TMDB addon (tmdb.elfhosted.com) is the metadata source: it speaks the
// Stremio addon protocol like Cinemeta did, but answers in the viewer's
// language and knows the IMDb id of everything, which is what the stream
// plugins need. Every response is CORS-open, so the site talks to it
// directly. The TV app goes through its own server instead
// (catalogViaServer, internal/httpapi/catalog.go), which keeps a copy on the
// home network and falls back here when it cannot answer.
const TMDB = 'https://tmdb.elfhosted.com'
const SERVER = '/api/catalog'
let origin = TMDB

/** Catalog requests go through this page's server (the TV app does this). */
export function catalogViaServer(): void {
  origin = SERVER
}

function metadataBase(): string {
  // Mirrors useT: pt-BR unless the viewer picked English.
  let language = 'pt-BR'
  try {
    if (localStorage.getItem('ss.language') === 'en') language = 'en-US'
  } catch {}
  return `${origin}/${encodeURIComponent(JSON.stringify({ language }))}`
}

export type MetaType = 'movie' | 'series'

export interface CatalogMeta {
  id: string
  type: MetaType
  name: string
  poster: string
  releaseInfo: string
  /** Paisagem do titulo, quando o catalogo manda — e o que o destaque do topo usa. */
  background?: string
  description?: string
}

export interface MetaVideo {
  id: string
  season: number
  episode: number
  name: string
  released?: string
  thumbnail?: string
  overview?: string
}

export interface MetaDetail extends CatalogMeta {
  /** The id Torrentio-style stream sources answer to; the catalog's own id may be a tmdb: one. */
  imdbId: string | null
  background: string
  logo: string
  description: string
  runtime: string
  imdbRating: string
  genres: string[]
  cast: string[]
  director: string[]
  videos: MetaVideo[]
  /** Trailers no YouTube, os dublados primeiro (o catalogo diz "dub"/"dublado" no titulo). */
  trailers: MetaTrailer[]
}

export interface MetaTrailer {
  ytId: string
  title: string
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/

/** Le `trailerStreams` (com titulo) e, sem ele, `trailers` (so o id). */
export function parseTrailers(value: Record<string, unknown>): MetaTrailer[] {
  const out: MetaTrailer[] = []
  const seen = new Set<string>()
  const add = (ytId: unknown, title: unknown) => {
    if (typeof ytId !== 'string' || !YT_ID.test(ytId) || seen.has(ytId)) return
    seen.add(ytId)
    out.push({ ytId, title: typeof title === 'string' ? title : '' })
  }
  if (Array.isArray(value.trailerStreams)) {
    for (const raw of value.trailerStreams) {
      if (typeof raw === 'object' && raw !== null) add((raw as Record<string, unknown>).ytId, (raw as Record<string, unknown>).title)
    }
  }
  if (Array.isArray(value.trailers)) {
    for (const raw of value.trailers) {
      if (typeof raw === 'object' && raw !== null) add((raw as Record<string, unknown>).source, '')
    }
  }
  const dubbed = (trailer: MetaTrailer) => /dub/i.test(trailer.title)
  return [...out.filter(dubbed), ...out.filter((trailer) => !dubbed(trailer))].slice(0, 6)
}

const cache = new Map<string, Promise<unknown>>()

async function getJSON<T>(url: string): Promise<T> {
  let pending = cache.get(url)
  if (!pending) {
    const get = (from: string) => fetch(from).then((response) => {
      if (!response.ok) throw new Error(`tmdb ${response.status}`)
      return response.json() as Promise<unknown>
    })
    // An older server has no copy to give (404) or cannot reach the internet
    // itself: ask the addon directly, as before.
    pending = url.startsWith(`${SERVER}/`)
      ? get(url).catch(() => get(TMDB + url.slice(SERVER.length)))
      : get(url)
    cache.set(url, pending)
    pending.catch(() => cache.delete(url))
  }
  return await (pending as Promise<T>)
}

function isMetaType(value: unknown): value is MetaType {
  return value === 'movie' || value === 'series'
}

/** Anything missing a field a poster card needs is dropped rather than rendered broken. */
export function parseCatalogMetas(payload: unknown, fallbackType?: MetaType): CatalogMeta[] {
  if (typeof payload !== 'object' || payload === null) return []
  const metas = (payload as { metas?: unknown }).metas
  if (!Array.isArray(metas)) return []
  const result: CatalogMeta[] = []
  for (const value of metas) {
    if (typeof value !== 'object' || value === null) continue
    const meta = value as Record<string, unknown>
    const type = isMetaType(meta.type) ? meta.type : fallbackType
    if (typeof meta.id !== 'string' || meta.id === '' || typeof meta.name !== 'string' || !type) continue
    result.push({
      id: meta.id,
      type,
      name: meta.name,
      poster: typeof meta.poster === 'string' ? meta.poster : '',
      releaseInfo: typeof meta.releaseInfo === 'string' ? meta.releaseInfo : '',
      ...(typeof meta.background === 'string' && meta.background ? { background: meta.background } : {}),
      ...(typeof meta.description === 'string' && meta.description ? { description: meta.description } : {}),
    })
  }
  return result
}

export function parseMetaDetail(payload: unknown): MetaDetail | null {
  if (typeof payload !== 'object' || payload === null) return null
  const meta = (payload as { meta?: unknown }).meta
  if (typeof meta !== 'object' || meta === null) return null
  const value = meta as Record<string, unknown>
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || !isMetaType(value.type)) return null
  const strings = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : []
  const videos: MetaVideo[] = []
  if (Array.isArray(value.videos)) {
    for (const raw of value.videos) {
      if (typeof raw !== 'object' || raw === null) continue
      const video = raw as Record<string, unknown>
      if (typeof video.id !== 'string' || typeof video.season !== 'number' || typeof video.episode !== 'number') continue
      videos.push({
        id: video.id,
        season: video.season,
        episode: video.episode,
        name: typeof video.name === 'string' ? video.name : '',
        released: typeof video.released === 'string' ? video.released : undefined,
        thumbnail: typeof video.thumbnail === 'string' ? video.thumbnail : undefined,
        overview: typeof video.overview === 'string' ? video.overview : undefined,
      })
    }
  }
  const imdbId = typeof value.imdb_id === 'string' && /^tt\d+$/.test(value.imdb_id)
    ? value.imdb_id
    : (/^tt\d+$/.test(value.id) ? value.id : null)
  return {
    id: value.id,
    type: value.type,
    name: value.name,
    imdbId,
    poster: typeof value.poster === 'string' ? value.poster : '',
    releaseInfo: typeof value.releaseInfo === 'string' ? value.releaseInfo : (typeof value.year === 'string' ? value.year : ''),
    background: typeof value.background === 'string' ? value.background : '',
    logo: typeof value.logo === 'string' ? value.logo : '',
    description: typeof value.description === 'string' ? value.description : '',
    runtime: typeof value.runtime === 'string' ? value.runtime : '',
    imdbRating: typeof value.imdbRating === 'string' ? value.imdbRating : '',
    genres: strings(value.genre ?? value.genres),
    cast: strings(value.cast),
    director: strings(value.director),
    videos,
    trailers: parseTrailers(value),
  }
}

// The addon names genres in the configured language, so the English names
// the rows are written with get translated before they go on the URL.
const GENRES_PT: Record<string, string> = {
  Action: 'Ação', Comedy: 'Comédia', Animation: 'Animação', Drama: 'Drama', Crime: 'Crime',
  Horror: 'Terror', Romance: 'Romance', Family: 'Família', Fantasy: 'Fantasia', Mystery: 'Mistério',
  Documentary: 'Documentário', Adventure: 'Aventura', 'Science Fiction': 'Ficção científica', War: 'Guerra',
  History: 'História', Music: 'Música', Western: 'Faroeste', Thriller: 'Thriller',
}

/** The catalog's genre for a genre name as a title page shows it (pt-BR or English). */
export function genreFromLabel(label: string): string | undefined {
  if (label in GENRES_PT) return label
  return Object.keys(GENRES_PT).find((genre) => GENRES_PT[genre] === label)
}

function localizeGenre(genre: string, base: string): string {
  return base.includes('pt-BR') ? (GENRES_PT[genre] ?? genre) : genre
}

/** A list's address after the addon origin (what the server's catalog copy is keyed by). */
export function catalogPath(type: MetaType, genre?: string): string {
  const base = metadataBase()
  const extra = genre ? `/genre=${encodeURIComponent(localizeGenre(genre, base))}` : ''
  return `${base.slice(origin.length)}/catalog/${type}/tmdb.top${extra}.json`
}

export async function fetchCatalog(type: MetaType, genre?: string): Promise<CatalogMeta[]> {
  const payload = await getJSON<unknown>(origin + catalogPath(type, genre))
  return parseCatalogMetas(payload, type)
}

export async function fetchMeta(type: MetaType, id: string): Promise<MetaDetail | null> {
  const payload = await getJSON<unknown>(`${metadataBase()}/meta/${type}/${encodeURIComponent(id)}.json`)
  return parseMetaDetail(payload)
}

/** Fans out to both types; results interleave by each list's own ranking, movies first on ties. */
export async function searchCatalog(query: string): Promise<CatalogMeta[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const search = `search=${encodeURIComponent(trimmed)}`
  const [movies, series] = await Promise.all(
    (['movie', 'series'] as const).map(async (type) => {
      try {
        const payload = await getJSON<unknown>(`${metadataBase()}/catalog/${type}/tmdb.search/${search}.json`)
        return parseCatalogMetas(payload, type)
      } catch {
        return []
      }
    }),
  )
  const merged: CatalogMeta[] = []
  for (let index = 0; index < Math.max(movies.length, series.length); index += 1) {
    if (index < movies.length) merged.push(movies[index])
    if (index < series.length) merged.push(series[index])
  }
  return merged
}

/** Uma busca de um tipo so; e o que as colecoes por produtora usam para achar cada titulo. */
export async function searchByType(type: MetaType, query: string): Promise<CatalogMeta[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const payload = await getJSON<unknown>(`${metadataBase()}/catalog/${type}/tmdb.search/search=${encodeURIComponent(trimmed)}.json`)
  return parseCatalogMetas(payload, type)
}
