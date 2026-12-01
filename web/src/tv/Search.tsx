import { useEffect, useRef, useState } from 'react'
import { searchByType, type CatalogMeta, type MetaType } from '../catalog/tmdb'
import { listEntryToMeta, useMyList } from '../myList'
import { focusFirst } from './focus'
import { Icon, PosterCard, Row } from './ui'

const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('')

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Uma grade de cartoes; cada linha e uma fileira do foco. */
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

const TYPES: Array<[MetaType, string]> = [['movie', 'Filmes'], ['series', 'Séries']]

export function Search({ active, onOpen }: { active: boolean; onOpen: (meta: CatalogMeta) => void }) {
  const [query, setQuery] = useState('')
  // Uma fileira por tipo, sempre na mesma ordem: cada uma aparece quando
  // chega, sem mudar a outra de lugar.
  const [found, setFound] = useState<Partial<Record<MetaType, CatalogMeta[]>>>({})
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const queryRef = useRef(query)
  queryRef.current = query

  useEffect(() => {
    if (active && rootRef.current && !rootRef.current.contains(document.activeElement)) focusFirst(rootRef.current)
  }, [active])

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) { setFound({}); setBusy(false); return }
    let live = true
    setBusy(true)
    const timer = window.setTimeout(() => {
      // Ate chegar a nova, fica na tela a fileira da busca anterior.
      void Promise.all(TYPES.map(([type]) => searchByType(type, text).catch(() => []).then((metas) => {
        if (live) setFound((now) => ({ ...now, [type]: metas.slice(0, 20) }))
      }))).then(() => { if (live) setBusy(false) })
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
        {TYPES.map(([type, title]) => {
          const metas = found[type]
          if (!metas && busy) {
            return (
              <Row key={type} title={title} first>
                {Array.from({ length: 5 }, (_, i) => <div key={i} className="tv-poster tv-skeleton" />)}
              </Row>
            )
          }
          if (!metas || metas.length === 0) return null
          // Outra lista comeca do comeco, e nao onde a anterior estava.
          return (
            <Row key={`${type}:${metas[0].id}`} title={title}>
              {metas.map((meta) => <PosterCard key={meta.id} meta={meta} onSelect={onOpen} />)}
            </Row>
          )
        })}
        {!busy && query.trim().length >= 2 && !found.movie?.length && !found.series?.length
          ? <p className="tv-empty">Nada encontrado para “{query.trim()}”. Tente outro nome ou escreva de outro jeito.</p> : null}
        {query.trim().length < 2 ? <p className="tv-empty">Digite o nome de um filme, série ou ator.</p> : null}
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
