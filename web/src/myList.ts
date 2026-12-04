import { useEffect, useState } from 'react'
import type { CatalogMeta } from './catalog/tmdb'
import { scopedKey } from './profileScope'

/**
 * "Minha lista": o que a pessoa marcou para ver depois. Fica no navegador,
 * como os Recentes - cada aparelho tem a sua.
 */
const KEY = 'ss.mylist.v1'
const EVENT = 'ss:mylist'
const MAX = 200

export interface ListEntry {
  type: CatalogMeta['type']
  id: string
  name: string
  poster: string
  background?: string
  releaseInfo: string
  addedAt: number
}

const keyOf = (type: string, id: string) => `${type}:${id}`

export function readList(): ListEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(scopedKey(KEY)) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter((entry): entry is ListEntry => (
      typeof entry === 'object' && entry !== null
      && (entry.type === 'movie' || entry.type === 'series')
      && typeof entry.id === 'string' && typeof entry.name === 'string'
    ))
  } catch {
    return []
  }
}

function write(entries: ListEntry[]) {
  try {
    localStorage.setItem(scopedKey(KEY), JSON.stringify(entries.slice(0, MAX)))
  } catch {}
  window.dispatchEvent(new Event(EVENT))
}

export function inList(type: string, id: string): boolean {
  return readList().some((entry) => keyOf(entry.type, entry.id) === keyOf(type, id))
}

/** Liga ou desliga; devolve se ficou na lista. */
export function toggleList(meta: Pick<CatalogMeta, 'type' | 'id' | 'name' | 'poster' | 'background' | 'releaseInfo'>): boolean {
  const entries = readList()
  const key = keyOf(meta.type, meta.id)
  if (entries.some((entry) => keyOf(entry.type, entry.id) === key)) {
    write(entries.filter((entry) => keyOf(entry.type, entry.id) !== key))
    return false
  }
  write([{
    type: meta.type, id: meta.id, name: meta.name, poster: meta.poster,
    background: meta.background, releaseInfo: meta.releaseInfo, addedAt: Date.now(),
  }, ...entries])
  return true
}

export function subscribeList(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === scopedKey(KEY)) listener() }
  window.addEventListener(EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useMyList(): ListEntry[] {
  const [entries, setEntries] = useState(readList)
  useEffect(() => subscribeList(() => setEntries(readList())), [])
  return entries
}

export function useInList(type: string, id: string): boolean {
  const list = useMyList()
  return list.some((entry) => keyOf(entry.type, entry.id) === keyOf(type, id))
}

export function listEntryToMeta(entry: ListEntry): CatalogMeta {
  return { id: entry.id, type: entry.type, name: entry.name, poster: entry.poster, background: entry.background, releaseInfo: entry.releaseInfo }
}
