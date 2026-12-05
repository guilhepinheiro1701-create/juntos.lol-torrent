import { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogMeta } from '../catalog/tmdb'
import { listEntryToMeta, toggleList, useInList, useMyList } from '../myList'
import { isFinished, recentFor, subscribeRecents, type RecentEntry } from '../recents'
import { Ambient } from './Ambient'
import { ContinueCard } from './Continue'
import { CATEGORIES, meta as loadMeta, rowCatalog, savedCatalog, studiosList, tasteRows, type Category, type RowDef, type Studio } from './data'
import { focusFirst } from './focus'
import { CategoryCard, GlassRound, Icon, PosterCard, Row, StudioCard, TitleArt, Top10Card } from './ui'
import { setFocusedRow } from './rowWindow'
import { loadImage } from './art'
import { fxTier } from './fx'
import { Backdrop } from './Backdrop'
import { ambientOf, backdropOf, entryMeta, hero, remainingLabel } from './media'
import { readBrief, type Brief } from './saved'
import { splitRecents, useRecents } from './recentList'

export interface BrowseProps {
  rows: RowDef[]
  /** Assistir direto do destaque (sem a pagina do titulo). */
  onPlay?: (meta: CatalogMeta) => void
  /** So o inicio mostra Continuar e Minha lista. */
  personal?: boolean
  active: boolean
  onOpen: (meta: CatalogMeta) => void
  onResume?: (entry: RecentEntry) => void
  /** Os cartoes de categorias e produtoras (so no inicio). */
  onCategory?: (category: Category) => void
  onStudio?: (studio: Studio) => void
}

type RowState = { status: 'loading' } | { status: 'ready'; metas: CatalogMeta[] } | { status: 'error' }

/** Quanto esperar a pessoa parar num cartao antes de trocar o destaque. */
const SETTLE_MS = 260
/** E antes de adiantar o que vem depois, com a tela ja quieta. */
const AHEAD_MS = 500
/** Altura (px do topo) da primeira fileira em foco: o destaque fica a vista em cima. */
const FIRST_AT = 600
/** E das outras: o destaque ja saiu da tela. */
const DEEP_AT = 140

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

/** O titulo do destaque: segue o cartao focado, trocando so depois de uma pausa. */
function useHeroShown(active: boolean, deepNow: () => boolean): { shown: CatalogMeta | null; known: Brief | null } {
  const deep = useRef(deepNow)
  deep.current = deepNow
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
      // Longe do topo a arte esta escondida: trocar so gastaria a TV (decodificar,
      // desfocar, medir a cor) na hora em que a pessoa aperta a proxima tecla.
      timer = window.setTimeout(() => { if (!deep.current()) setShown(hero.get()) }, SETTLE_MS)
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
  const known = shown ? (detail?.of === shown ? detail.brief : readBrief(shown.type, shown.id)) : null
  return { shown, known }
}

/** A arte do destaque, na tela inteira, atras de tudo (nao rola com a pagina). */
function HeroBackdrop({ shown, known }: { shown: CatalogMeta | null; known: Brief | null }) {
  if (!shown) return <div className="tv-hero" />
  // Com fundo no catalogo, ele fica: trocar por outro do mesmo titulo so pisca.
  const art = backdropOf({ background: shown.background || known?.background, poster: shown.poster })
  const title = `${shown.type}:${shown.id}`
  return (
    <div className="tv-hero">
      <Ambient key={`luz ${title}`} src={ambientOf(shown)} onTint={(color) => tintCard(title, color)} frost />
      <Backdrop src={art} className="tv-hero-art" />
      <div className="tv-hero-shade" />
      <div className="tv-hero-dim" />
    </div>
  )
}

interface HeroInfoProps {
  shown: CatalogMeta | null
  known: Brief | null
  featured: CatalogMeta[]
  onOpen: (meta: CatalogMeta) => void
  onPlay?: (meta: CatalogMeta) => void
}

/**
 * O texto e os botoes do destaque, dentro da pagina (sobem com ela). Assistir
 * toca direto, sem passar pela pagina do titulo; a seta passa para o proximo
 * destaque, como num carrossel.
 */
function HeroInfo({ shown, known, featured, onOpen, onPlay }: HeroInfoProps) {
  const saved = useInList(shown?.type ?? 'movie', shown?.id ?? '')
  const [, bump] = useState(0)
  useEffect(() => subscribeRecents(() => bump((n) => n + 1)), [])
  if (!shown) return <div className="tv-hero-slot" data-scroll-top />
  const year = (known?.releaseInfo || shown.releaseInfo || '').slice(0, 4)
  const facts = [
    shown.type === 'series' ? 'Série' : 'Filme',
    known?.genres.slice(0, 2).join(' · '),
    year,
    known?.runtime,
    known?.imdbRating ? `★ ${known.imdbRating}` : '',
  ].filter(Boolean)
  const text = known?.description || shown.description || ''
  const title = `${shown.type}:${shown.id}`
  const recent = recentFor(shown.type, [shown.id])
  const resumable = recent && !isFinished(recent) && recent.positionMs > 30_000 ? recent : null
  const at = featured.findIndex((meta) => meta.id === shown.id && meta.type === shown.type)
  const nextFeatured = featured.length > 1 ? featured[(at + 1) % featured.length] : null
  return (
    <div className="tv-hero-slot" data-scroll-top>
      <div className="tv-hero-info" key={title}>
        <TitleArt logo={known?.logo} name={shown.name} className="is-hero" />
        <div className="tv-facts">{facts.map((fact, i) => <span key={i}>{fact}</span>)}</div>
        {text ? <p className="tv-hero-text">{text}</p> : null}
      </div>
      <div className="tv-actions tv-hero-actions" data-row>
        {onPlay ? (
          <button type="button" className="tv-btn is-primary" data-focus data-autofocus onClick={() => onPlay(shown)}>
            <Icon name="play" size={34} />
            <span>{resumable ? 'Continuar' : 'Assistir'}{resumable ? <small>{remainingLabel(resumable)}</small> : null}</span>
          </button>
        ) : null}
        <GlassRound icon="info" tip="Detalhes" autofocus={!onPlay} onClick={() => onOpen(shown)} />
        <GlassRound icon={saved ? 'check' : 'list'} tip={saved ? 'Na minha lista' : 'Minha lista'} on={saved} onClick={() => toggleList(shown)} />
        {nextFeatured ? <GlassRound icon="chevron" tip="Próximo destaque" onClick={() => hero.set(nextFeatured)} /> : null}
      </div>
      {featured.length > 1 ? (
        <div className="tv-hero-dots" aria-hidden="true">
          {featured.map((meta, i) => <span key={meta.id} className={i === at ? 'is-on' : undefined} />)}
        </div>
      ) : null}
    </div>
  )
}

/** A parte da lista que a fileira mostra. */
function slice(row: RowDef, metas: CatalogMeta[]): CatalogMeta[] {
  // No legado, metade dos cartoes por fileira: menos elementos na pagina.
  const count = fxTier() === 'legacy' ? 12 : 24
  return row.top10 ? metas.slice(0, 10) : metas.slice(row.skip ?? 0, (row.skip ?? 0) + count)
}

/** As listas guardadas so valem para as fileiras do catalogo (nao produtora nem recomendacao filtrada). */
function savedFor(row: RowDef) {
  return row.studio || row.exclude ? null : savedCatalog(row.type, row.genre)
}

function useStudios(on: boolean): Studio[] {
  const [list, setList] = useState<Studio[]>([])
  useEffect(() => {
    if (!on) return
    let live = true
    void studiosList().then((found) => { if (live) setList(found) })
    return () => { live = false }
  }, [on])
  return list
}

export function Browse({ rows: baseRows, personal, active, onOpen, onResume, onPlay, onCategory, onStudio }: BrowseProps) {
  // As fileiras guardadas aparecem no primeiro quadro.
  const [states, setStates] = useState<Record<string, RowState>>(() => {
    const first: Record<string, RowState> = {}
    for (const row of baseRows) {
      const saved = savedFor(row)
      first[row.key] = saved ? { status: 'ready', metas: slice(row, saved.metas) } : { status: 'loading' }
    }
    return first
  })
  const list = useMyList()
  const recents = useRecents(active)
  // As recomendacoes do perfil: do que ele viu por ultimo e do que marcou.
  const tastes = personal ? [
    ...recents.slice(0, 4).map((entry) => ({ type: entry.type, id: entry.catalogId, name: entry.name, watched: true })),
    ...list.slice(0, 3).map((entry) => ({ type: entry.type, id: entry.id, name: entry.name, watched: false })),
  ] : []
  const tasteKey = tastes.map((t) => `${t.type}:${t.id}`).join(',')
  // Sem a ficha guardada nao ha genero: busca agora, a fileira vem na proxima vez.
  const [briefs, gotBriefs] = useState(0)
  useEffect(() => {
    let live = true
    const missing = tastes.slice(0, 4).filter((taste) => !readBrief(taste.type, taste.id))
    if (missing.length > 0) {
      void Promise.all(missing.map((taste) => loadMeta(taste.type, taste.id))).then(() => { if (live) gotBriefs((n) => n + 1) })
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasteKey])
  const forYou = useMemo(() => tasteRows(tastes, (type, id) => readBrief(type, id)?.genres),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasteKey, briefs])
  const rows = useMemo(() => [...baseRows, ...forYou], [baseRows, forYou])
  const studios = useStudios(Boolean(onStudio))
  const rootRef = useRef<HTMLDivElement>(null)
  const { shown, known } = useHeroShown(active, () => rootRef.current?.classList.contains('is-deep') ?? false)
  const focusedOnce = useRef(false)
  const touched = useRef(false)

  useEffect(() => {
    let live = true
    for (const row of rows) {
      const saved = savedFor(row)
      if (saved?.fresh) continue
      if (!saved) setStates((prev) => (prev[row.key] ? prev : { ...prev, [row.key]: { status: 'loading' } }))
      rowCatalog(row).then((metas) => {
        // Com a fileira ja na tela e a pessoa navegando, nada muda de lugar
        // debaixo dela: a lista nova, ja guardada, entra na proxima abertura.
        if (!live || (saved && touched.current)) return
        setStates((prev) => ({ ...prev, [row.key]: { status: 'ready', metas: slice(row, metas) } }))
      }, () => { if (live && !saved) setStates((prev) => ({ ...prev, [row.key]: { status: 'error' } })) })
    }
    return () => { live = false }
  }, [rows])

  const firstReady = baseRows.map((row) => states[row.key]).find((state) => state?.status === 'ready')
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
  const topReady = baseRows.map((row) => states[row.key]).find((state) => state?.status !== 'error')?.status === 'ready'
  useEffect(() => {
    if (!active || !topReady) return
    const timer = window.setTimeout(() => {
      if (!touched.current && rootRef.current) focusFirst(rootRef.current)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [active, topReady])

  // O carrossel do destaque: os primeiros da primeira fileira do catalogo.
  const featured = firstReady?.status === 'ready' ? firstReady.metas.slice(0, 6) : []

  // Longe do topo, a arte escurece (o texto do destaque ja saiu da tela).
  // Direto na classe: um estado aqui redesenharia todas as fileiras.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onFocus = (event: FocusEvent) => {
      const row = (event.target as HTMLElement | null)?.closest('[data-row]')
      // A fileira em foco (o destaque conta como antes da primeira).
      const order = row?.getAttribute('data-order')
      setFocusedRow(order == null ? -1 : Number(order))
      const rows = Array.from(root.querySelectorAll('.tv-scroll-inner > [data-row], .tv-scroll-inner > .tv-hero-slot [data-row]'))
      root.classList.toggle('is-deep', row ? rows.indexOf(row) > 1 : false)
    }
    root.addEventListener('focusin', onFocus)
    return () => root.removeEventListener('focusin', onFocus)
  }, [])

  // Progresso por titulo, para a barrinha nos cartazes de quem esta no meio.
  const progressOf = new Map<string, number>()
  for (const entry of recents) {
    if (entry.durationMs > 0 && !isFinished(entry) && entry.positionMs > 30_000) progressOf.set(`${entry.type}:${entry.catalogId}`, entry.positionMs / entry.durationMs)
  }
  let index = 0

  const renderRow = (row: RowDef) => {
    const state = states[row.key]
    if (state?.status === 'error') return null
    if (!state || state.status === 'loading') {
      return (
        <Row key={row.key} title={row.title} first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
          {Array.from({ length: 8 }, (_, i) => <div key={i} className={row.top10 ? 'tv-top10 tv-skeleton' : 'tv-poster tv-skeleton'} />)}
        </Row>
      )
    }
    if (state.metas.length === 0) return null
    return (
      <Row key={row.key} title={row.title} first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
        {state.metas.map((meta, i) => (row.top10
          ? <Top10Card key={meta.id} meta={meta} rank={i + 1} onSelect={onOpen} />
          : <PosterCard key={meta.id} meta={meta} onSelect={onOpen} progress={progressOf.get(`${meta.type}:${meta.id}`)} />))}
      </Row>
    )
  }

  return (
    <div className="tv-browse" ref={rootRef}>
      <HeroBackdrop shown={shown} known={known} />
      <div className="tv-rows" data-scroll={DEEP_AT}>
        <div className="tv-scroll-inner">
        <HeroInfo shown={shown} known={known} featured={featured} onOpen={onOpen} onPlay={onPlay} />
        {continuing.length > 0 ? (
          <Row title="Continuar assistindo" first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
            {continuing.map((entry) => {
              const asMeta = entryMeta(entry)
              return <ContinueCard key={entry.key} entry={entry} onSelect={() => (onResume ? onResume(entry) : onOpen(asMeta))} onFocusMeta={() => hero.set(asMeta)} />
            })}
          </Row>
        ) : null}
        {personal && list.length > 0 ? (
          <Row title="Minha lista" first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
            {list.slice(0, 30).map((entry) => {
              const asMeta = listEntryToMeta(entry)
              return <PosterCard key={`${entry.type}:${entry.id}`} meta={asMeta} onSelect={onOpen} />
            })}
          </Row>
        ) : null}
        {/* O Top 10, depois as recomendacoes do perfil, as categorias e as produtoras, e o resto do catalogo. */}
        {baseRows.slice(0, 2).map(renderRow)}
        {forYou.map(renderRow)}
        {onCategory ? (
          <Row title="Categorias" first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
            {CATEGORIES.map((category) => <CategoryCard key={category.key} category={category} onSelect={onCategory} />)}
          </Row>
        ) : null}
        {onStudio && studios.length > 0 ? (
          <Row title="Produtoras e canais" first={index === 0} order={index} scrollAt={index++ === 0 ? FIRST_AT : undefined}>
            {studios.map((studio) => <StudioCard key={studio.id} studio={studio} onSelect={onStudio} />)}
          </Row>
        ) : null}
        {baseRows.slice(2).map(renderRow)}
        <div className="tv-rows-end" />
        </div>
      </div>
    </div>
  )
}
