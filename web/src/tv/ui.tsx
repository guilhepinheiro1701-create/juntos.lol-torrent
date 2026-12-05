import { createContext, memo, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CatalogMeta } from '../catalog/tmdb'
import { direct, loadImage, sized } from './art'
import { categoryArt } from './data'
import { cardData, hero } from './media'
import type { Category, Studio } from './data'
import { useFxTier } from './fx'
import { useLiquidGlass } from './liquidGlass'
import { useNearFocus } from './rowWindow'

const PATHS: Record<string, string> = {
  home: 'M12 3 2 11h3v9h5v-6h4v6h5v-9h3z',
  search: 'M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm5.3 10.9 5.4 5.4-1.4 1.4-5.4-5.4z',
  movie: 'M4 4h16v16H4zm2 2v2h2V6zm10 0v2h2V6zM6 10v4h12v-4zm0 6v2h2v-2zm10 0v2h2v-2z',
  series: 'M3 6h18v12H3zm2 2v8h14V8zm4-6 3 3 3-3 1.4 1.4L13 6h-2L7.6 3.4z',
  list: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  history: 'M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 5l-1.5 1.4A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z',
  check: 'm9.5 16.2-4.2-4.2-1.4 1.4 5.6 5.6 11-11-1.4-1.4z',
  settings: 'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM10.6 2h2.8l.5 2.6 1.7.7 2.2-1.5 2 2-1.5 2.2.7 1.7 2.6.5v2.8l-2.6.5-.7 1.7 1.5 2.2-2 2-2.2-1.5-1.7.7-.5 2.6h-2.8l-.5-2.6-1.7-.7-2.2 1.5-2-2 1.5-2.2-.7-1.7L2 13.4v-2.8l2.6-.5.7-1.7L3.8 6.2l2-2 2.2 1.5 1.7-.7z',
  play: 'M7 4v16l13-8z',
  info: 'M11 10h2v7h-2zm0-3h2v2h-2zm1-5a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  trailer: 'M4 5h16v14H4zm2 2v10h12V7zm3 2 6 3-6 3z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
  del: 'M22 5v14H8l-6-7 6-7zm-2 2H9l-4.3 5L9 17h11zm-8.6 2 2.1 2.1L15.6 9 17 10.4 14.9 12.5 17 14.6l-1.4 1.4-2.1-2.1-2.1 2.1-1.4-1.4 2.1-2.1-2.1-2.1z',
  space: 'M4 10h2v3h12v-3h2v5H4z',
  pause: 'M6 4h4v16H6zm8 0h4v16h-4z',
  back10: 'M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  fwd10: 'M12 5V1l5 5-5 5V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z',
  subs: 'M3 4h18v16H3zm2 2v12h14V6zm2 7h4v2H7zm6 0h4v2h-4zm-6-3h10v2H7z',
  next: 'M6 5v14l9-7zm10 0h2v14h-2z',
  restart: 'M12 4V1L8 5l4 4V6a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  chevron: 'M8.6 5.4 10 4l8 8-8 8-1.4-1.4 6.6-6.6z',
  chevronLeft: 'M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z',
  plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z',
  edit: 'm4 17.2 10.6-10.6 2.8 2.8L6.8 20H4zM16 5.2l1.4-1.4a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1 0 1.4L18.8 8z',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v13h10V5zm5 14.2a1 1 0 1 0 0 1.6 1 1 0 0 0 0-1.6z',
  profile: 'M12 3a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 11c4.4 0 8 2 8 4.5V21H4v-2.5C4 16 7.6 14 12 14z',
}

export function Icon({ name, size = 32 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="tv-icon">
      <path d={PATHS[name] ?? ''} fill="currentColor" />
    </svg>
  )
}

/**
 * Dentro de uma fileira, quem decide quando as imagens sao pedidas e a
 * fileira inteira (um alvo so por fileira, nao um por cartao: o observador
 * recalculava ~150 alvos a cada quadro de animacao). Fora dela, cada imagem.
 */
const RowNear = createContext<boolean | null>(null)

// Um observador so para todas as imagens: a imagem so e pedida quando chega
// perto da tela (inclusive por transform, que o IntersectionObserver enxerga).
const waiting = new Map<Element, () => void>()
let observer: IntersectionObserver | null = null
function watch(element: Element, show: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { show(); return () => {} }
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const reveal = waiting.get(entry.target)
        waiting.delete(entry.target)
        observer?.unobserve(entry.target)
        reveal?.()
      }
    }, { rootMargin: '1300px 900px' })
  }
  waiting.set(element, show)
  observer.observe(element)
  return () => { waiting.delete(element); observer?.unobserve(element) }
}

/** Imagem preguicosa que aparece suave quando carrega (e some sem quebrar quando falha). */
export function Img({ src, className, alt = '', eager }: { src?: string; className?: string; alt?: string; eager?: boolean }) {
  const rowNear = useContext(RowNear)
  const [selfNear, setNear] = useState(Boolean(eager))
  const near = Boolean(eager) || (rowNear ?? selfNear)
  const inRow = rowNear !== null
  const [loaded, setLoaded] = useState<string | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (near || inRow || !holder.current) return
    return watch(holder.current, () => setNear(true))
  }, [near, inRow])
  const check = useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0) setLoaded(img.getAttribute('src'))
  }, [])
  // O servidor nao tem a imagem (ou nao a guarda): direto da internet.
  const [viaInternet, setViaInternet] = useState<string | null>(null)
  const from = src && viaInternet === src ? direct(src) ?? src : src
  if (!src || !from || broken === src) return <div className={`${className ?? ''} tv-img-missing`} />
  if (!near) return <div ref={holder} className={`${className ?? ''} tv-img-missing`} />
  return (
    <img ref={check} decoding="async" className={`${className ?? ''} tv-img${loaded === from ? ' is-in' : ''}`} src={from} alt={alt}
      onLoad={() => setLoaded(from)} onError={() => (from === src && direct(src) ? setViaInternet(src) : setBroken(src))} />
  )
}

/**
 * O logotipo do titulo, ou o nome enquanto ele nao chega. A altura e fixa e o
 * texto fica embaixo: trocar um pelo outro nao mexe no resto da tela.
 */
export function TitleArt({ logo, name, className }: { logo?: string; name: string; className: string }) {
  const src = sized(logo, 'w500')
  const [ready, setReady] = useState<{ src: string; url: string } | null>(null)
  useEffect(() => {
    if (!src) return
    let live = true
    void loadImage(src).then((image) => { if (live && image) setReady({ src, url: image.src }) })
    return () => { live = false }
  }, [src])
  return (
    <div className={`tv-title-art ${className}`}>
      {src && ready?.src === src ? <img src={ready.url} alt={name} /> : <h1>{name}</h1>}
    </div>
  )
}

interface CardProps {
  meta: CatalogMeta
  onSelect: (meta: CatalogMeta) => void
  onFocusMeta?: (meta: CatalogMeta) => void
}

export const PosterCard = memo(function PosterCard({ meta, onSelect, onFocusMeta, progress }: CardProps & { progress?: number }) {
  return (
    <button type="button" className="tv-card tv-poster" data-focus {...cardData(meta)} aria-label={meta.name} onClick={() => onSelect(meta)} onFocus={() => (onFocusMeta ?? hero.set)(meta)}>
      <Img src={sized(meta.poster, 'w342')} className="tv-poster-img" />
      {!meta.poster ? <span className="tv-poster-name">{meta.name}</span> : null}
      {progress ? <span className="tv-poster-bar"><span style={{ width: `${Math.round(progress * 100)}%` }} /></span> : null}
    </button>
  )
})

/**
 * Cartao de categoria: a arte de um titulo daquele genero, tingida com a cor
 * da categoria, e o nome grande. A arte vem do servidor (so as primeiras de
 * cada genero) e aparece quando a fileira chega perto.
 */
export const CategoryCard = memo(function CategoryCard({ category, onSelect }: { category: Category; onSelect: (category: Category) => void }) {
  const near = useContext(RowNear)
  const [art, setArt] = useState<string | undefined>()
  useEffect(() => {
    if (near === false) return
    let live = true
    void categoryArt(category).then((found) => { if (live && found[0]) setArt(sized(found[0].background, 'w780')) })
    return () => { live = false }
  }, [category, near])
  const [from, to] = category.colors
  return (
    <button type="button" className="tv-card tv-category" data-focus aria-label={category.label} onClick={() => onSelect(category)}
      style={{ backgroundImage: `linear-gradient(135deg, ${from}, ${to})` }}>
      {art ? <Img src={art} className="tv-category-art" eager /> : null}
      <span className="tv-category-tint" style={{ backgroundImage: `linear-gradient(28deg, ${from} 0%, ${from}cc 30%, ${to}00 72%)` }} />
      <span className="tv-category-label">{category.label}</span>
    </button>
  )
})

/** Cartao de produtora: o logotipo em branco sobre vidro escuro (o nome, se o logo nao vier). */
export const StudioCard = memo(function StudioCard({ studio, onSelect }: { studio: Studio; onSelect: (studio: Studio) => void }) {
  const near = useContext(RowNear)
  const [broken, setBroken] = useState(false)
  const showLogo = studio.logo && !broken && near !== false
  return (
    <button type="button" className="tv-card tv-studio" data-focus aria-label={studio.name} onClick={() => onSelect(studio)}>
      {showLogo
        ? <img className={`tv-studio-logo is-${studio.id}`} src={studio.logo} alt="" decoding="async" onError={() => setBroken(true)} />
        : <span className={`tv-studio-name tv-studio-${studio.id}`}>{studio.name}</span>}
    </button>
  )
})

export const Top10Card = memo(function Top10Card({ meta, rank, onSelect, onFocusMeta }: CardProps & { rank: number }) {
  return (
    <button type="button" className="tv-card tv-top10" data-focus {...cardData(meta)} aria-label={`${rank}. ${meta.name}`} onClick={() => onSelect(meta)} onFocus={() => (onFocusMeta ?? hero.set)(meta)}>
      <span className="tv-top10-rank">{rank}</span>
      <span className="tv-top10-poster"><Img src={sized(meta.poster, 'w342')} className="tv-poster-img" /></span>
    </button>
  )
})

export function Row({ title, children, first, scrollAt, order }: { title: string; children: ReactNode; first?: boolean; scrollAt?: number; order?: number }) {
  const ref = useRef<HTMLElement>(null)
  const nearFocus = useNearFocus(order)
  // As capas sao pedidas com a fileira ainda a umas tres fileiras de distancia:
  // quando a pessoa chega nela, ja estao la.
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !ref.current) return
    return watch(ref.current, () => setNear(true))
  }, [near])
  return (
    <section ref={ref} className={`tv-row${first ? ' is-first' : ''}`} data-row data-scroll-at={scrollAt} data-order={order}>
      <h2 className="tv-row-title">{title}</h2>
      <div className="tv-row-clip">
        <div className="tv-row-track" data-track="0"><RowNear.Provider value={near && nearFocus}>{children}</RowNear.Provider></div>
      </div>
    </section>
  )
}

export function Spinner() {
  return <div className="tv-spinner" />
}

/**
 * Botao redondo de vidro (Detalhes, Minha lista, proximo destaque). No nivel
 * "vidro" ele refrata o que esta atras; nos outros, fosco ou pre-renderizado.
 */
export function GlassRound({ icon, tip, on, autofocus, onClick }: { icon: string; tip: string; on?: boolean; autofocus?: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLiquidGlass(ref, 39, useFxTier() === 'glass')
  return (
    <button ref={ref} type="button" className={`tv-btn tv-btn-round tv-glass${on ? ' is-on' : ''}`} data-focus data-autofocus={autofocus ? true : undefined} aria-label={tip} onClick={onClick}>
      <Icon name={icon} size={36} /><span className="tv-btn-tip">{tip}</span>
    </button>
  )
}
