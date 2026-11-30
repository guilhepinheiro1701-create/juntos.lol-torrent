import { useEffect, useRef, useState } from 'react'
import type { CatalogMeta, MetaDetail } from '../catalog/tmdb'
import { listEntryToMeta, useMyList } from '../myList'
import { isFinished, type RecentEntry } from '../recents'
import { Ambient } from './Ambient'
import { ContinueCard } from './Continue'
import { catalog, meta as loadMeta, type RowDef } from './data'
import { focusFirst } from './focus'
import { Img, PosterCard, Row, Top10Card } from './ui'
import { ambientOf, hero, sized } from './media'
import { splitRecents, useRecents } from './recentList'

export interface BrowseProps {
  rows: RowDef[]
  /** So o inicio mostra Continuar e Minha lista. */
  personal?: boolean
  active: boolean
  onOpen: (meta: CatalogMeta) => void
  onResume?: (entry: RecentEntry) => void
}

type RowState = { status: 'loading' } | { status: 'ready'; metas: CatalogMeta[] } | { status: 'error' }

/** O destaque do topo: acompanha o cartao focado, com os detalhes buscados depois de uma pausa. */
function Hero() {
  const [detail, setDetail] = useState<MetaDetail | null>(null)
  const [shown, setShown] = useState<CatalogMeta | null>(hero.get)
  // Espera a pessoa parar num cartao: passar rapido nao troca a imagem grande.
  useEffect(() => {
    let timer = 0
    const off = hero.subscribe(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setShown(hero.get()), 260)
    })
    return () => { off(); window.clearTimeout(timer) }
  }, [])
  useEffect(() => {
    setDetail(null)
    if (!shown) return
    let live = true
    const timer = window.setTimeout(() => {
      void loadMeta(shown.type, shown.id).then((value) => { if (live) setDetail(value) })
    }, 450)
    return () => { live = false; window.clearTimeout(timer) }
  }, [shown])
  if (!shown) return <div className="tv-hero" />
  const art = sized(detail?.background || shown.background, 'w1280') || sized(shown.poster, 'w780')
  const year = (detail?.releaseInfo || shown.releaseInfo || '').slice(0, 4)
  const facts = [
    shown.type === 'series' ? 'Série' : 'Filme',
    year,
    detail?.runtime,
    detail?.imdbRating ? `★ ${detail.imdbRating}` : '',
    detail?.genres.slice(0, 3).join(' · '),
  ].filter(Boolean)
  const text = detail?.description || shown.description || ''
  return (
    <div className="tv-hero">
      <Ambient key={ambientOf(shown)} src={ambientOf(shown)} />
      <Img key={art} src={art} className="tv-hero-art" eager />
      <div className="tv-hero-shade" />
      <div className="tv-hero-info" key={shown.id}>
        {detail?.logo ? <Img src={detail.logo} className="tv-hero-logo" alt={shown.name} /> : <h1 className="tv-hero-title">{shown.name}</h1>}
        <div className="tv-facts">{facts.map((fact, i) => <span key={i}>{fact}</span>)}</div>
        {text ? <p className="tv-hero-text">{text}</p> : null}
      </div>
    </div>
  )
}

export function Browse({ rows, personal, active, onOpen, onResume }: BrowseProps) {
  const [states, setStates] = useState<Record<string, RowState>>({})
  const list = useMyList()
  const recents = useRecents(active)
  const rootRef = useRef<HTMLDivElement>(null)
  const focusedOnce = useRef(false)

  useEffect(() => {
    let live = true
    for (const row of rows) {
      setStates((prev) => (prev[row.key] ? prev : { ...prev, [row.key]: { status: 'loading' } }))
      catalog(row.type, row.genre).then((metas) => {
        if (!live) return
        const picked = row.top10 ? metas.slice(0, 10) : metas.slice(row.skip ?? 0, (row.skip ?? 0) + 24)
        setStates((prev) => ({ ...prev, [row.key]: { status: 'ready', metas: picked } }))
      }, () => { if (live) setStates((prev) => ({ ...prev, [row.key]: { status: 'error' } })) })
    }
    return () => { live = false }
  }, [rows])

  const firstReady = rows.map((row) => states[row.key]).find((state) => state?.status === 'ready')
  useEffect(() => {
    if (!hero.get() && firstReady?.status === 'ready' && firstReady.metas[0]) hero.set(firstReady.metas[0])
  }, [firstReady])

  // Primeiro foco quando a primeira fileira chega.
  useEffect(() => {
    if (!active || focusedOnce.current || !firstReady) return
    focusedOnce.current = true
    const root = rootRef.current
    if (root && !root.contains(document.activeElement)) window.setTimeout(() => focusFirst(root), 30)
  }, [active, firstReady])

  // As fileiras chegam em qualquer ordem, e o primeiro foco vai para a que
  // chegar antes: o app abria no meio da pagina. Quando a do topo chega, volta
  // para ela - se ninguem mexeu no controle ainda.
  const touched = useRef(false)
  useEffect(() => {
    const onKey = () => { touched.current = true }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const topReady = rows.map((row) => states[row.key]).find((state) => state?.status !== 'error')?.status === 'ready'
  useEffect(() => {
    if (!active || !topReady) return
    const timer = window.setTimeout(() => {
      if (!touched.current && rootRef.current) focusFirst(rootRef.current)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [active, topReady])

  // Progresso por titulo, para a barrinha nos cartazes de quem esta no meio.
  const progressOf = new Map<string, number>()
  for (const entry of recents) {
    if (entry.durationMs > 0 && !isFinished(entry) && entry.positionMs > 30_000) progressOf.set(`${entry.type}:${entry.catalogId}`, entry.positionMs / entry.durationMs)
  }
  const continuing = personal ? splitRecents(recents).watching.slice(0, 12) : []
  let index = 0

  return (
    <div className="tv-browse" ref={rootRef}>
      <Hero />
      <div className="tv-rows" data-scroll="0">
        <div className="tv-scroll-inner">
        {continuing.length > 0 ? (
          <Row title="Continuar assistindo" first={index++ === 0}>
            {continuing.map((entry) => {
              const asMeta: CatalogMeta = { id: entry.catalogId, type: entry.type, name: entry.name, poster: entry.poster, background: entry.background, releaseInfo: '' }
              return <ContinueCard key={entry.key} entry={entry} onSelect={() => (onResume ? onResume(entry) : onOpen(asMeta))} onFocusMeta={() => hero.set(asMeta)} />
            })}
          </Row>
        ) : null}
        {personal && list.length > 0 ? (
          <Row title="Minha lista" first={index++ === 0}>
            {list.slice(0, 30).map((entry) => {
              const asMeta = listEntryToMeta(entry)
              return <PosterCard key={`${entry.type}:${entry.id}`} meta={asMeta} onSelect={onOpen} />
            })}
          </Row>
        ) : null}
        {rows.map((row) => {
          const state = states[row.key]
          if (state?.status === 'error') return null
          if (!state || state.status === 'loading') {
            return (
              <Row key={row.key} title={row.title} first={index++ === 0}>
                {Array.from({ length: 8 }, (_, i) => <div key={i} className={row.top10 ? 'tv-top10 tv-skeleton' : 'tv-poster tv-skeleton'} />)}
              </Row>
            )
          }
          if (state.metas.length === 0) return null
          return (
            <Row key={row.key} title={row.title} first={index++ === 0}>
              {state.metas.map((meta, i) => (row.top10
                ? <Top10Card key={meta.id} meta={meta} rank={i + 1} onSelect={onOpen} />
                : <PosterCard key={meta.id} meta={meta} onSelect={onOpen} progress={progressOf.get(`${meta.type}:${meta.id}`)} />))}
            </Row>
          )
        })}
        <div className="tv-rows-end" />
        </div>
      </div>
    </div>
  )
}
