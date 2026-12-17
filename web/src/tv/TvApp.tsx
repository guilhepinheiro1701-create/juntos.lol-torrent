import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CatalogMeta, MetaDetail, MetaVideo } from '../catalog/tmdb'
import { translate } from '../i18n/useT'
import { isTorrentError, torrentErrorKey } from '../torrentErrors'
import { Browse } from './Browse'
import { ContinueScreen } from './Continue'
import { HOME_ROWS, MOVIE_ROWS, SERIES_ROWS, categoryRows, studioRows, type RowDef } from './data'
import { Details } from './Details'
import { KEY, focusElement, focusFirst, isKey, move, rememberContent, throttleRepeat, type Direction } from './focus'
import { MyListScreen, Search } from './Search'
import { SettingsScreen } from './SettingsScreen'
import { NoSourcesError, episodeName, prefetchSources, rememberFalseDub, startTitle, type StartStage } from './start'
import { readTvSettings } from './settings'
import { lighter } from './slowSource'
import type { QualityChoice } from '../catalog/autoPick'
import { meta as loadMeta } from './data'
import { episodeLabel, isFinished, recentFor, type RecentEntry } from '../recents'
import { useFxTier } from './fx'
import { useFrost } from './frost'
import { useLiquidGlass } from './liquidGlass'
import type { TitlePick } from '../catalog/MetaDetails'
import { watchServer } from '../serverWatch'
import { TvPlayer } from './TvPlayer'
import { Backdrop } from './Backdrop'
import { Clock } from './Clock'
import { backdropOf, entryMeta } from './media'
import { Icon } from './ui'
import { exitApp, registerRemoteKeys } from './tizen'
import { ProfileImage } from './avatars'
import { currentProfile } from './profiles'

type Section = 'search' | 'home' | 'continue' | 'movies' | 'series' | 'list' | 'settings'

type Layer =
  | { kind: 'details'; item: CatalogMeta; back: HTMLElement | null }
  | { kind: 'player'; roomId: string; title: string; subtitle?: string; backdrop?: string; badges: string[]; next?: { label: string; play: () => void }; restart: (positionMs: number) => void; sourceFailed?: () => void; falseDub?: () => void; slowSource?: (positionMs: number) => void; back: HTMLElement | null }
  | { kind: 'trailer'; ytId: string; back: HTMLElement | null }
  /** Uma categoria ou produtora: as fileiras dela, com o destaque no topo. */
  | { kind: 'collection'; title: string; rows: RowDef[]; back: HTMLElement | null }

type NewLayer = Layer extends infer L ? (L extends Layer ? Omit<L, 'back'> : never) : never

interface Starting {
  title: string
  subtitle?: string
  backdrop?: string
  stage: StartStage
  info?: string
  abort: AbortController
}

const NAV: Array<{ key: Section; label: string; icon: string }> = [
  { key: 'search', label: 'Buscar', icon: 'search' },
  { key: 'home', label: 'Início', icon: 'home' },
  { key: 'continue', label: 'Continuar assistindo', icon: 'history' },
  { key: 'movies', label: 'Filmes', icon: 'movie' },
  { key: 'series', label: 'Séries', icon: 'series' },
  { key: 'list', label: 'Minha lista', icon: 'list' },
  { key: 'settings', label: 'Configurações', icon: 'settings' },
]

const STAGES: Record<StartStage, string> = {
  search: 'Procurando as melhores fontes…',
  connect: 'Conectando…',
  retry: 'Essa fonte não respondeu, tentando outra…',
  open: 'Abrindo o vídeo…',
}

const pace = throttleRepeat(110)
/** Uma sala que some logo depois de refeita nao e refeita para sempre. */
const RESTART_EVERY_MS = 60_000
/** Quantas fontes mortas a TV troca sozinha antes de mostrar o erro. */
const MAX_SOURCE_RETRIES = 2

const ARROWS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

/** O episodio depois deste (pulando especiais), ou nada. */
function nextEpisode(detail: MetaDetail, video: MetaVideo): MetaVideo | undefined {
  const sorted = detail.videos.filter((v) => v.season > 0).sort((a, b) => a.season - b.season || a.episode - b.episode)
  const at = sorted.findIndex((v) => v.season === video.season && v.episode === video.episode)
  return at >= 0 ? sorted[at + 1] : undefined
}

function errorMessage(error: unknown): string {
  if (error instanceof NoSourcesError) return 'Nenhuma fonte disponível para este título agora. Tente outro título ou mais tarde.'
  if (isTorrentError(error)) return translate('pt-BR', torrentErrorKey(error))
  return 'Não foi possível abrir este título. Confira se o servidor do juntos está ligado e tente de novo.'
}

/** Onde o painel fica na tela (px): o vidro pre-renderizado se alinha por aqui. */
const PANEL_LEFT = 24
const PANEL_TOP = 24

/**
 * O menu lateral: um painel de vidro flutuante. Ele desliza com o vidro
 * pre-renderizado (barato); o vidro de verdade so entra com ele parado (CSS).
 */
function NavPanel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const tier = useFxTier()
  useFrost(ref, true, PANEL_LEFT, PANEL_TOP)
  useLiquidGlass(ref, 40, tier === 'glass', 14)
  return <div className="tv-nav-panel" ref={ref}>{children}</div>
}

export function TvApp({ onSwitchProfile }: { onSwitchProfile?: () => void }) {
  const profile = currentProfile()
  const [section, setSection] = useState<Section>('home')
  const [visited, setVisited] = useState<Set<Section>>(() => new Set(['home']))
  const [layers, setLayers] = useState<Layer[]>([])
  const [starting, setStarting] = useState<Starting | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [confirmExit, setConfirmExit] = useState(false)
  const [online, setOnline] = useState(true)
  const toastTimer = useRef(0)
  const navRef = useRef<HTMLElement>(null)

  useEffect(registerRemoteKeys, [])

  // Mouse (o ponteiro de alguns controles Samsung, ou testando no PC): o
  // cursor aparece, passar por cima foca, clicar abre. Qualquer tecla esconde.
  useEffect(() => {
    const root = document.documentElement
    let lastMove = 0
    const onMove = (event: MouseEvent) => {
      if (event.movementX === 0 && event.movementY === 0) return
      lastMove = Date.now()
      root.classList.add('tv-pointer')
    }
    const onOver = (event: MouseEvent) => {
      if (Date.now() - lastMove > 400) return
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-focus]')
      if (target && target !== document.activeElement && document.querySelector('[data-layer-top]')?.contains(target)) focusElement(target, false)
    }
    const onKey = () => root.classList.remove('tv-pointer')
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mouseover', onOver, { passive: true })
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseover', onOver)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])


  const say = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 6_000)
  }, [])

  const push = useCallback((layer: NewLayer) => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setLayers((stack) => [...stack, { ...layer, back } as Layer])
  }, [])

  const pop = useCallback(() => {
    setLayers((stack) => {
      const top = stack[stack.length - 1]
      if (top?.back) {
        const target = top.back
        window.setTimeout(() => { if (target.isConnected) focusElement(target, false) }, 30)
      }
      return stack.slice(0, -1)
    })
  }, [])

  // So no modo de desenvolvimento: abre o player direto (#play=SALA), para
  // testar os controles sem passar pelo torrent.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const match = /^#play=([A-Z0-9]+)$/.exec(location.hash)
    if (match) push({ kind: 'player', roomId: match[1], title: 'Teste', subtitle: 'Episódio de teste', badges: ['4K', 'HDR', 'Dublado · Dual'], next: { label: 'T1:E2 · Próximo', play: () => {} }, restart: () => {} })
  }, [push])

  const open = useCallback((item: CatalogMeta) => push({ kind: 'details', item }), [push])

  const lastRestart = useRef(-Infinity)
  const play = useCallback((detail: MetaDetail, video: MetaVideo | undefined, resumeAtMs: number, preferred?: TitlePick, avoid: string[] = [], quality?: QualityChoice) => {
    const abort = new AbortController()
    const subtitle = video ? `T${video.season}:E${video.episode}${video.name ? ` · ${video.name}` : ''}` : undefined
    const backdrop = backdropOf(detail)
    setStarting({ title: detail.name, subtitle, backdrop, stage: 'search', abort })
    startTitle(detail, video, abort.signal, (stage, info) => setStarting((now) => (now && now.abort === abort ? { ...now, stage, info } : now)), resumeAtMs, preferred, avoid, quality)
      .then(({ roomId, badges, infoHash, resolution }) => {
        if (abort.signal.aborted) return
        setStarting(null)
        const following = video ? nextEpisode(detail, video) : undefined
        // O proximo episodio ja vai sendo buscado enquanto este toca.
        if (following) window.setTimeout(() => prefetchSources(detail, following), 20_000)
        const next = following ? {
          label: `T${following.season}:E${following.episode}${following.name ? ` · ${following.name}` : ''}`,
          play: () => { popRef.current(); window.setTimeout(() => playRef.current(detail, following, 0), 50) },
        } : undefined
        // A sala sumiu no servidor (queda longa, reinicio): abre outra na
        // mesma versao e no mesmo ponto.
        const restart = (positionMs: number) => {
          const again = performance.now() - lastRestart.current < RESTART_EVERY_MS
          lastRestart.current = performance.now()
          if (again) {
            popRef.current()
            say('A sessão terminou de novo. O ponto está salvo em Continuar assistindo.')
            return
          }
          const pick = recentFor(detail.type, [detail.imdbId, detail.id])?.pick
          popRef.current()
          window.setTimeout(() => playRef.current(detail, video, positionMs, pick), 50)
        }
        // A fonte morreu antes de o filme comecar: outra, ate duas vezes.
        const sourceFailed = avoid.length < MAX_SOURCE_RETRIES && infoHash !== '' ? () => {
          popRef.current()
          say('Essa fonte não entregou o vídeo. Tentando outra…')
          window.setTimeout(() => playRef.current(detail, video, resumeAtMs, undefined, [...avoid, infoHash]), 50)
        } : undefined
        // Dizia dublado e veio sem portugues: fica lembrada, e quem quer
        // dublado vai para a proxima fonte.
        const falseDub = () => {
          rememberFalseDub(infoHash)
          if (readTvSettings().language !== 'dubbed' || !sourceFailed) return
          popRef.current()
          say('Essa versão dizia ser dublada, mas não tem áudio em português. Procurando outra…')
          window.setTimeout(() => playRef.current(detail, video, resumeAtMs, undefined, [...avoid, infoHash]), 50)
        }
        // Chega mais devagar do que toca: uma versao mais leve, deste ponto.
        // Sem uma qualidade abaixo, outra fonte da mesma.
        const slowSource = avoid.length < MAX_SOURCE_RETRIES && infoHash !== '' ? (positionMs: number) => {
          popRef.current()
          const down = lighter(resolution)
          say(down ? 'Essa versão chega mais devagar do que o filme toca. Trocando por uma mais leve…' : 'Essa fonte chega mais devagar do que o filme toca. Trocando por outra…')
          window.setTimeout(() => playRef.current(detail, video, positionMs, undefined, [...avoid, infoHash], down ?? (resolution as QualityChoice)), 50)
        } : undefined
        push({ kind: 'player', roomId, title: video ? episodeName(detail.name, video) : detail.name, subtitle: video?.name, backdrop, badges, next, restart, sourceFailed, falseDub, slowSource })
      }, (error: unknown) => {
        if (abort.signal.aborted) return
        console.error('tv start failed', error)
        setStarting(null)
        say(errorMessage(error))
      })
  }, [push, say])
  const playRef = useRef(play)
  playRef.current = play

  /** "Continuar assistindo": direto para o player, na mesma versao e no mesmo ponto. */
  const resume = useCallback((entry: RecentEntry) => {
    const abort = new AbortController()
    setStarting({ title: entry.name, subtitle: episodeLabel(entry) || undefined, backdrop: backdropOf(entry), stage: 'search', abort })
    void loadMeta(entry.type, entry.catalogId).then((detail) => {
      if (abort.signal.aborted) return
      setStarting(null)
      const video = detail && entry.season != null ? detail.videos.find((v) => v.season === entry.season && v.episode === entry.episode) : undefined
      // Sem os detalhes, ou sem aquele episodio, abre a pagina do titulo:
      // sem o episodio, a serie seria procurada como se fosse um filme.
      if (!detail || (entry.season != null && !video)) {
        push({ kind: 'details', item: entryMeta(entry) })
        return
      }
      playRef.current(detail, video, isFinished(entry) ? 0 : entry.positionMs, entry.pick)
    })
  }, [push])
  const popRef = useRef(pop)
  popRef.current = pop

  /**
   * "Assistir" no destaque do inicio: toca direto, sem a pagina do titulo. O
   * que ja foi comecado continua de onde parou; serie sem historico comeca no
   * primeiro episodio.
   */
  const playMeta = useCallback((item: CatalogMeta) => {
    const entry = recentFor(item.type, [item.id])
    if (entry) { resume(entry); return }
    const abort = new AbortController()
    setStarting({ title: item.name, backdrop: backdropOf(item), stage: 'search', abort })
    void loadMeta(item.type, item.id).then((detail) => {
      if (abort.signal.aborted) return
      setStarting(null)
      const first = detail?.type === 'series'
        ? detail.videos.filter((v) => v.season > 0).sort((a, b) => a.season - b.season || a.episode - b.episode)[0]
        : undefined
      if (!detail || (detail.type === 'series' && !first)) { push({ kind: 'details', item }); return }
      playRef.current(detail, first, 0)
    })
  }, [push, resume])

  const goSection = useCallback((next: Section) => {
    setSection(next)
    setVisited((seen) => (seen.has(next) ? seen : new Set([...seen, next])))
  }, [])

  // Ao trocar de secao, o foco vai para o conteudo dela.
  const sectionRefs = useRef<Partial<Record<Section, HTMLDivElement | null>>>({})
  useEffect(() => {
    const root = sectionRefs.current[section]
    if (root && navRef.current?.contains(document.activeElement)) {
      const timer = window.setTimeout(() => {
        if (!navRef.current?.contains(document.activeElement)) return
        const list = root.querySelectorAll('[data-focus]')
        if (list.length > 0) focusFirst(root)
      }, 60)
      return () => window.clearTimeout(timer)
    }
  }, [section])

  const current = NAV.find((item) => item.key === section) ?? NAV[1]
  const top = layers[layers.length - 1]
  const playerOn = top?.kind === 'player'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (playerOn && !starting) return // o player cuida das proprias teclas
      if (isKey(event, KEY.back)) {
        event.preventDefault()
        if (starting) { starting.abort.abort(); setStarting(null); return }
        if (confirmExit) { setConfirmExit(false); return }
        if (layers.length > 0) { pop(); return }
        const inNav = navRef.current?.contains(document.activeElement)
        // Como no controle da Apple: longe do topo, Voltar sobe para o topo
        // da tela; no topo, abre o menu; no menu, volta ao inicio e sai.
        const root = sectionRefs.current[section]
        const inner = root?.querySelector<HTMLElement>('.tv-scroll-inner')
        if (!inNav && root && inner && root.contains(document.activeElement) && /,\s*-[1-9]/.test(inner.style.transform)) {
          focusFirst(root)
          return
        }
        if (!inNav) {
          rememberContent(document.activeElement as HTMLElement | null)
          const current = navRef.current?.querySelector<HTMLElement>('.tv-nav-item.is-on')
          focusElement(current ?? null, false)
          return
        }
        if (section !== 'home') { goSection('home'); return }
        setConfirmExit(true)
        return
      }
      if (starting) { event.preventDefault(); return }
      const direction = ARROWS[event.key]
      if (direction) {
        event.preventDefault()
        if (pace(event)) move(direction)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layers.length, playerOn, starting, confirmExit, section, pop, goSection])

  useEffect(() => {
    if (confirmExit) window.setTimeout(() => focusFirst(document.querySelector('.tv-confirm') ?? document), 20)
  }, [confirmExit])

  // Algo sempre focado: se o foco caiu no vazio (tela trocou), volta.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      if (starting || playerOn) return
      const layer = document.querySelector('[data-layer-top]')
      if (layer) focusFirst(layer)
    }, 800)
    return () => window.clearInterval(timer)
  }, [starting, playerOn])

  const baseOnTop = layers.length === 0 && !starting && !confirmExit

  // Versao nova no servidor entra sozinha, mas so com a TV parada no
  // catalogo: nunca com algo aberto, nem no meio de uma busca digitada.
  const canReloadRef = useRef(false)
  canReloadRef.current = baseOnTop && section !== 'search'
  useEffect(() => watchServer({ page: '/tv/', canReload: () => canReloadRef.current, onOnline: setOnline }), [])

  return (
    <div className="tv-app">
      <div className={`tv-base${layers.length > 0 ? ' is-covered' : ''}`} data-layer-top={baseOnTop ? true : undefined}>
        <nav className="tv-nav" ref={navRef} data-nav>
          <div className="tv-nav-pill tv-glass" aria-hidden="true">
            <Icon name="chevronLeft" size={26} />
            <span className="tv-nav-pill-icon"><Icon name={current.icon} size={30} /></span>
            <span>{current.label}</span>
          </div>
          <NavPanel>
            <div className="tv-nav-head"><span className="tv-nav-brand">juntos</span><Clock className="tv-nav-clock" /></div>
            <div className="tv-nav-items">
              {NAV.map((item) => (
                <button key={item.key} type="button" data-focus className={`tv-nav-item${section === item.key ? ' is-on' : ''}`} data-nav-current={section === item.key ? true : undefined}
                  onClick={() => goSection(item.key)}>
                  <Icon name={item.icon} size={34} />
                  <span className="tv-nav-label">{item.label}</span>
                </button>
              ))}
              {onSwitchProfile && profile ? (
                <button type="button" data-focus className="tv-nav-item tv-nav-profile" onClick={onSwitchProfile}>
                  <ProfileImage profile={profile} className="tv-nav-avatar" />
                  <span className="tv-nav-label">{profile.name} · Trocar perfil</span>
                </button>
              ) : null}
            </div>
          </NavPanel>
        </nav>
        <main className="tv-main">
          {Array.from(visited).map((key) => (
            <div key={key} className="tv-section" ref={(el) => { sectionRefs.current[key] = el }} style={key === section ? undefined : { display: 'none' }}>
              {key === 'home' ? <Browse rows={HOME_ROWS} personal active={key === section && baseOnTop} onOpen={open} onResume={resume} onPlay={playMeta}
                onCategory={(category) => push({ kind: 'collection', title: category.label, rows: categoryRows(category) })}
                onStudio={(studio) => push({ kind: 'collection', title: studio.name, rows: studioRows(studio) })} /> : null}
              {key === 'continue' ? <ContinueScreen active={key === section && baseOnTop} onResume={resume} /> : null}
              {key === 'movies' ? <Browse rows={MOVIE_ROWS} active={key === section && baseOnTop} onOpen={open} onPlay={playMeta} /> : null}
              {key === 'series' ? <Browse rows={SERIES_ROWS} active={key === section && baseOnTop} onOpen={open} onPlay={playMeta} /> : null}
              {key === 'search' ? <Search active={key === section && baseOnTop} onOpen={open} /> : null}
              {key === 'list' ? <MyListScreen active={key === section && baseOnTop} onOpen={open} /> : null}
              {key === 'settings' ? <SettingsScreen active={key === section && baseOnTop} /> : null}
            </div>
          ))}
        </main>
        <Clock className="tv-clock tv-glass" />
      </div>

      {layers.map((layer, index) => {
        const isTop = index === layers.length - 1 && !starting
        const hidden = index < layers.length - 1
        const key = `${layer.kind}-${index}`
        if (layer.kind === 'details') {
          return (
            <div key={key} className="tv-layer" data-layer-top={isTop ? true : undefined} style={hidden ? { display: 'none' } : undefined}>
              <Details item={layer.item} active={isTop} onPlay={play} onTrailer={(ytId) => push({ kind: 'trailer', ytId })} />
            </div>
          )
        }
        if (layer.kind === 'collection') {
          return (
            <div key={key} className="tv-layer tv-collection" data-layer-top={isTop ? true : undefined} style={hidden ? { display: 'none' } : undefined}>
              <div className="tv-collection-title tv-glass">{layer.title}</div>
              <Browse rows={layer.rows} active={isTop} onOpen={open} onPlay={playMeta} />
            </div>
          )
        }
        if (layer.kind === 'trailer') {
          return (
            <div key={key} className="tv-layer tv-trailer" data-layer-top={isTop ? true : undefined}>
              <iframe title="Trailer" tabIndex={-1} allow="autoplay; encrypted-media" referrerPolicy="strict-origin-when-cross-origin"
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(layer.ytId)}?autoplay=1&rel=0&modestbranding=1&hl=pt-BR&cc_lang_pref=pt`} />
              <div className="tv-trailer-hint">Aperte Voltar para sair do trailer</div>
            </div>
          )
        }
        return (
          <div key={key} className="tv-layer">
            <TvPlayer roomId={layer.roomId} title={layer.title} subtitle={layer.subtitle} backdrop={layer.backdrop} badges={layer.badges} next={layer.next} onRestart={layer.restart} onSourceFailed={layer.sourceFailed} onFalseDub={layer.falseDub} onSlowSource={layer.slowSource} onExit={pop} />
          </div>
        )
      })}

      {starting ? (
        <div className="tv-starting" data-layer-top>
          <Backdrop src={starting.backdrop} className="tv-starting-art" />
          <div className="tv-starting-shade" />
          <div className="tv-starting-body">
            <h1>{starting.title}</h1>
            {starting.subtitle ? <p className="tv-starting-sub">{starting.subtitle}</p> : null}
            <div className="tv-progress"><span /></div>
            <p className="tv-starting-stage">{STAGES[starting.stage]}</p>
            <p className="tv-starting-info">{starting.info ?? ''}</p>
            <p className="tv-hint">Aperte Voltar para cancelar</p>
          </div>
        </div>
      ) : null}

      {confirmExit ? (
        <div className="tv-confirm-wrap" data-layer-top>
          <div className="tv-confirm">
            <h2>Sair do juntos?</h2>
            <div className="tv-actions">
              <button type="button" className="tv-btn" data-focus data-autofocus onClick={() => setConfirmExit(false)}><span>Continuar aqui</span></button>
              <button type="button" className="tv-btn is-primary" data-focus onClick={exitApp}><span>Sair</span></button>
            </div>
          </div>
        </div>
      ) : null}

      {!online && !playerOn ? <div className="tv-offline" role="status">Sem conexão com o servidor do juntos. Reconectando…</div> : null}
      {toast ? <div className="tv-toast" role="status">{toast}</div> : null}
    </div>
  )
}
