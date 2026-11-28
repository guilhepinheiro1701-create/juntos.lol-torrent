import { fetchCatalog, fetchMeta, type CatalogMeta, type MetaDetail, type MetaType } from '../catalog/tmdb'

/** Pedidos ao catalogo guardados enquanto o app esta aberto: voltar a uma tela nao busca tudo de novo. */
const catalogs = new Map<string, Promise<CatalogMeta[]>>()
const metas = new Map<string, Promise<MetaDetail | null>>()

export function catalog(type: MetaType, genre?: string): Promise<CatalogMeta[]> {
  const key = `${type}|${genre ?? ''}`
  let pending = catalogs.get(key)
  if (!pending) {
    pending = fetchCatalog(type, genre).catch((error: unknown) => { catalogs.delete(key); throw error })
    catalogs.set(key, pending)
  }
  return pending
}

export function meta(type: MetaType, id: string): Promise<MetaDetail | null> {
  const key = `${type}|${id}`
  let pending = metas.get(key)
  if (!pending) {
    pending = fetchMeta(type, id).catch(() => { metas.delete(key); return null })
    metas.set(key, pending)
  }
  return pending
}

export interface RowDef {
  key: string
  title: string
  type: MetaType
  genre?: string
  top10?: boolean
  /** Pula os primeiros (que ja estao no Top 10). */
  skip?: number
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
