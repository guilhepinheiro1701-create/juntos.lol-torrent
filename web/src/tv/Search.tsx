import { useEffect, useRef, useState } from 'react'
import { searchCatalog, type CatalogMeta } from '../catalog/tmdb'
import { listEntryToMeta, useMyList } from '../myList'
import { focusFirst } from './focus'
import { Icon, PosterCard, Spinner } from './ui'

const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('')

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Uma grade de cartoes em linhas de 6; cada linha e uma fileira do foco. */
function Grid({ metas, onOpen }: { metas: CatalogMeta[]; onOpen: (meta: CatalogMeta) => void }) {
  return (
    <div className="tv-grid">
      {chunk(metas, 6).map((line, i) => (
        <div key={i} className="tv-grid-line" data-row>
          {line.map((meta) => <PosterCard key={`${meta.type}:${meta.id}`} meta={meta} onSelect={onOpen} />)}
        </div>
      ))}
    </div>
  )
}

export function Search({ active, onOpen }: { active: boolean; onOpen: (meta: CatalogMeta) => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CatalogMeta[] | null>(null)
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const queryRef = useRef(query)
  queryRef.current = query

  useEffect(() => {
    if (active && rootRef.current && !rootRef.current.contains(document.activeElement)) focusFirst(rootRef.current)
  }, [active])

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) { setResults(null); setBusy(false); return }
    let live = true
    setBusy(true)
    const timer = window.setTimeout(() => {
      searchCatalog(text).then((found) => { if (live) setResults(found.slice(0, 36)) }, () => { if (live) setResults([]) })
        .finally(() => { if (live) setBusy(false) })
    }, 450)
    return () => { live = false; window.clearTimeout(timer) }
  }, [query])

  // Teclado fisico (ou o do controle com teclado) tambem digita.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.keyCode === 8) {
        if (queryRef.current) { setQuery((q) => q.slice(0, -1)); event.preventDefault() }
        return
      }
      if (event.key.length === 1 && /[\p{L}\p{N} ]/u.test(event.key)) { setQuery((q) => (q + event.key).slice(0, 40)); event.preventDefault() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])

  const type = (key: string) => setQuery((q) => (q + key).slice(0, 40))

  return (
    <div className="tv-search" ref={rootRef}>
      <div className="tv-search-side">
        <div className={`tv-search-field${query ? '' : ' is-empty'}`}>
          <Icon name="search" size={34} /><span>{query || 'Buscar filmes e séries'}</span><i className="tv-caret" />
        </div>
        <div className="tv-keyboard">
          {chunk(KEYS, 6).map((line, i) => (
            <div key={i} className="tv-keyboard-line">
              {line.map((key, j) => (
                <button key={key} type="button" className="tv-key" data-focus data-autofocus={i === 0 && j === 0 ? true : undefined} onClick={() => type(key)}>{key}</button>
              ))}
            </div>
          ))}
          <div className="tv-keyboard-line">
            <button type="button" className="tv-key is-wide" data-focus onClick={() => type(' ')}><Icon name="space" size={30} /> Espaço</button>
            <button type="button" className="tv-key is-wide" data-focus onClick={() => setQuery((q) => q.slice(0, -1))}><Icon name="del" size={30} /> Apagar</button>
          </div>
          <div className="tv-keyboard-line">
            <button type="button" className="tv-key is-full" data-focus onClick={() => setQuery('')}>Limpar</button>
          </div>
        </div>
      </div>
      <div className="tv-search-results" data-scroll="40">
        <div className="tv-scroll-inner">
        {busy ? <div className="tv-center"><Spinner /></div> : null}
        {!busy && results && results.length === 0 ? <p className="tv-empty">Nada encontrado para “{query.trim()}”.</p> : null}
        {!busy && results && results.length > 0 ? <><h2 className="tv-row-title">Resultados</h2><Grid metas={results} onOpen={onOpen} /></> : null}
        {!results && !busy ? <p className="tv-empty">Digite o nome de um filme, série ou ator.</p> : null}
        </div>
      </div>
    </div>
  )
}

export function MyListScreen({ active, onOpen }: { active: boolean; onOpen: (meta: CatalogMeta) => void }) {
  const list = useMyList()
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active && rootRef.current && !rootRef.current.contains(document.activeElement)) focusFirst(rootRef.current)
  }, [active, list.length])
  return (
    <div className="tv-page" ref={rootRef}>
      <div className="tv-page-scroll" data-scroll="40">
        <div className="tv-scroll-inner">
        <h1 className="tv-page-title">Minha lista</h1>
        {list.length === 0
          ? <p className="tv-empty">Sua lista está vazia. Abra um título e escolha “Minha lista” para guardar aqui.</p>
          : <Grid metas={list.map(listEntryToMeta)} onOpen={onOpen} />}
        </div>
      </div>
    </div>
  )
}
