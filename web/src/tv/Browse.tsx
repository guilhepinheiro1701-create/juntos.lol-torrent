import { useEffect, useRef, useState } from 'react'
import type { CatalogMeta } from '../catalog/tmdb'
import { listEntryToMeta, useMyList } from '../myList'
import { isFinished, type RecentEntry } from '../recents'
import { Ambient } from './Ambient'
import { ContinueCard } from './Continue'
import { catalog, meta as loadMeta, savedCatalog, type RowDef } from './data'
import { focusFirst } from './focus'
import { PosterCard, Row, TitleArt, Top10Card } from './ui'
import { loadImage } from './art'
import { Backdrop } from './Backdrop'
import { ambientOf, backdropOf, entryMeta, hero } from './media'
import { readBrief, type Brief } from './saved'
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

/** Quanto esperar a pessoa parar num cartao antes de trocar o destaque. */
const SETTLE_MS = 260
/** E antes de adiantar o que vem depois, com a tela ja quieta. */
const AHEAD_MS = 500

/** Deixa prontas as artes dos cartoes ao lado e das fileiras vizinhas. */
function warmAround() {
  const card = document.activeElement
  const row = card?.closest('[data-row]')
  if (!card || !row) return
  const beside = [card.nextElementSibling, card.nextElementSibling?.nextElementSibling, card.previousElementSibling]
  const nearby = [row.nextElementSibling, row.previousElementSibling].map((other) => other?.querySelector('[data-art]'))
  for (const element of [...beside, ...nearby]) {
    const art = element?.getAttribute('data-art')
    if (art) void loadImage(art)
  }
}

/** O cartao em foco brilha com a cor do proprio titulo. */
function tintCard(title: string, color: string | null) {
  const card = document.activeElement
  if (!(card instanceof HTMLElement) || card.dataset.title !== title) return
  if (color) card.style.setProperty('--glow', color)
  else card.style.removeProperty('--glow')
}

/** O destaque do topo: acompanha o cartao focado, com os detalhes buscados depois de uma pausa. */
function Hero({ active }: { active: boolean }) {
  const [detail, setDetail] = useState<{ of: CatalogMeta; brief: Brief } | null>(null)
  const [shown, setShown] = useState<CatalogMeta | null>(hero.get)
  // Espera a pessoa parar num cartao: passar rapido nao troca a imagem grande.
  useEffect(() => {
    let timer = 0
    // O primeiro destaque nao troca nada: aparece ja.
    let first = hero.get() === null
    const off = hero.subscribe(() => {
      window.clearTimeout(timer)
      if (first) { first = false; setShown(hero.get()); return }
      timer = window.setTimeout(() => setShown(hero.get()), SETTLE_MS)
    })
    // Outra parte da tela pode ter escolhido antes desta comecar a ouvir.
    if (first && hero.get()) { first = false; setShown(hero.get()) }
    return () => { off(); window.clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (!shown || !active) return
    let live = true
    const timer = window.setTimeout(() => {
      warmAround()
      if (!readBrief(shown.type, shown.id)) {
        void loadMeta(shown.type, shown.id).then((value) => { if (live && value) setDetail({ of: shown, brief: value }) })
      }
    }, AHEAD_MS)
    return () => { live = false; window.clearTimeout(timer) }
  }, [shown, active])
  if (!shown) return <div className="tv-hero" />
  const known = detail?.of === shown ? detail.brief : readBrief(shown.type, shown.id)
  // Com fundo no catalogo, ele fica: trocar por outro do mesmo titulo so pisca.
  const art = backdropOf({ background: shown.background || known?.background, poster: shown.poster })
  const year = (known?.releaseInfo || shown.releaseInfo || '').slice(0, 4)
  const facts = [
    known?.imdbRating ? `★ ${known.imdbRating}` : '',
    year,
    shown.type === 'series' ? 'Série' : 'Filme',
    known?.runtime,
    known?.genres.slice(0, 3).join(', '),
  ].filter(Boolean)
  const text = known?.description || shown.description || ''
  const title = `${shown.type}:${shown.id}`
  return (
    <div className="tv-hero">
      <Ambient key={`luz ${title}`} src={ambientOf(shown)} onTint={(color) => tintCard(title, color)} />
      <Backdrop src={art} className="tv-hero-art" />
      <div className="tv-hero-shade" />
      <div className="tv-hero-info" key={title}>
        <TitleArt logo={known?.logo} name={shown.name} className="is-hero" />
        <div className="tv-facts">{facts.map((fact, i) => <span key={i}>{fact}</span>)}</div>
        {text ? <p className="tv-hero-text">{text}</p> : null}
      </div>
    </div>
  )
}

/** A parte da lista que a fileira mostra. */
function slice(row: RowDef, metas: CatalogMeta[]): CatalogMeta[] {
  return row.top10 ? metas.slice(0, 10) : metas.slice(row.skip ?? 0, (row.skip ?? 0) + 24)
}

export function Browse({ rows, personal, active, onOpen, onResume }: BrowseProps) {
  // As fileiras guardadas aparecem no primeiro quadro.
  const [states, setStates] = useState<Record<string, RowState>>(() => {
    const first: Record<string, RowState> = {}
    for (const row of rows) {
      const saved = savedCatalog(row.type, row.genre)
      first[row.key] = saved ? { status: 'ready', metas: slice(row, saved.metas) } : { status: 'loading' }
    }
    return first
  })
  const list = useMyList()
  const recents = useRecents(active)
  const rootRef = useRef<HTMLDivElement>(null)
  const focusedOnce = useRef(false)
  const touched = useRef(false)

  useEffect(() => {
    let live = true
    for (const row of rows) {
      const saved = savedCatalog(row.type, row.genre)
      if (saved?.fresh) continue
      catalog(row.type, row.genre).then((metas) => {
        // Com a fileira ja na tela e a pessoa navegando, nada muda de lugar
        // debaixo dela: a lista nova, ja guardada, entra na proxima abertura.
        if (!live || (saved && touched.current)) return
        setStates((prev) => ({ ...prev, [row.key]: { status: 'ready', metas: slice(row, metas) } }))
      }, () => { if (live && !saved) setStates((prev) => ({ ...prev, [row.key]: { status: 'error' } })) })
    }
    return () => { live = false }
  }, [rows])

  const firstReady = rows.map((row) => states[row.key]).find((state) => state?.status === 'ready')
  const continuing = personal ? splitRecents(recents).watching.slice(0, 12) : []
  // O primeiro destaque e o do primeiro cartao da tela, o mesmo que vai
  // receber o foco: outro apareceria so para ser trocado em seguida.
  const firstMeta = continuing[0] ? entryMeta(continuing[0])
    : personal && list[0] ? listEntryToMeta(list[0])
      : firstReady?.status === 'ready' ? firstReady.metas[0] : undefined
  const firstKey = firstMeta ? `${firstMeta.type}:${firstMeta.id}` : ''
  useEffect(() => {
    if (!hero.get() && firstMeta) hero.set(firstMeta)
    // firstKey diz quando o primeiro cartao muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey])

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
  let index = 0

  return (
    <div className="tv-browse" ref={rootRef}>
      <Hero active={active} />
      <div className="tv-rows" data-scroll="0">
        <div className="tv-scroll-inner">
        {continuing.length > 0 ? (
          <Row title="Continuar assistindo" first={index++ === 0}>
            {continuing.map((entry) => {
              const asMeta = entryMeta(entry)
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
