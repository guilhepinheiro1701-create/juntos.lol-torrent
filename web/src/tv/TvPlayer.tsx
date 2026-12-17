import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type Hls from 'hls.js'
import { leaveRoom, reportPosition } from '../remoteTorrent'
import { chooseAudio, honestBadges, isFalseDub, isPortuguese } from './audioChoice'
import { isHeavyVideo, PACE_MS, PlaybackStats } from './playbackStats'
import { backAction, EXIT_CONFIRM_MS, isSamePress } from './playerBack'
import { formatClock, notePosition, takeResumeAt } from '../recents'
import { REGION_BEHIND_MS, regionFor, regionHolds, reloadVersion } from '../player/regions'
import type { RoomInfo, TrackInfo } from '../types'
import { lastUploadFailureDetail, subscribeUploadDone } from '../upload'
import { KEY, focusFirst, isKey, move } from './focus'
import { Backdrop } from './Backdrop'
import { MEDIA_SOFT_TRIES, patient, Recovery } from './recovery'
import { Icon } from './ui'
import { readTvSettings } from './settings'
import { formatWait, leadNeeded, leadOf, MAX_LEAD_WAIT_MS, ProductionPace, shouldSwitch, waitMs } from './slowSource'
import { cueAt, parseVtt, type TvCue } from './vtt'

interface TvPlayerProps {
  roomId: string
  title: string
  subtitle?: string
  backdrop?: string
  /** Badges da fonte em uso (ex.: "4K", "Dublado"). */
  badges?: string[]
  /** O episodio seguinte, quando ha. */
  next?: { label: string; play: () => void }
  /** A sala nao existe mais: abre outra, a partir deste ponto do filme. */
  onRestart: (positionMs: number) => void
  /** A fonte nao entregou o filme antes de ele comecar: tentar outra. */
  onSourceFailed?: () => void
  /** O selo dizia dublado e as faixas nao tem portugues. */
  onFalseDub?: () => void
  /** A fonte chega mais devagar do que o filme toca: trocar por uma mais leve, deste ponto. */
  onSlowSource?: (positionMs: number) => void
  onExit: () => void
}

const POLL_MS = 2_000
/** Sem um byte do torrent neste tempo, a fonte esta morta (o servidor so
 * desistiria depois de tres tentativas de um minuto cada). */
const DEAD_SOURCE_MS = 75_000
const POLL_TIMEOUT_MS = 8_000
const REPORT_MS = 5_000
const OVERLAY_MS = 5_000
/** De quanto em quanto os numeros da reproducao vao para o log do servidor. */
const STATS_MS = 30_000
const SCRUB_COMMIT_MS = 850
const NEXT_COUNTDOWN_S = 10
/** Quanto do video pesado ja assistido fica guardado na TV. */
const HEAVY_BACK_BUFFER_S = 6

/** Preparando ha muito tempo sem ter recebido nada do torrent. */
export function deadSource(info: Pick<RoomInfo, 'status' | 'preparation'>, elapsedMs: number): boolean {
  if (info.status === 'ready' || elapsedMs < DEAD_SOURCE_MS) return false
  const swarm = info.preparation?.swarm
  return (swarm?.haveBytes ?? 0) === 0 && (swarm?.downSpeed ?? 0) === 0
}

/** O que o servidor diz em ingles, dito para quem esta no sofa. */
function roomFailure(message: string | undefined): string {
  if (!message) return 'Não foi possível preparar este título.'
  if (/remux failed|ffprobe|stalled/i.test(message)) return 'Esta fonte não entregou o vídeo. Tente outra versão.'
  return message
}

function safeLanguage(language: string): string {
  return language && language.length <= 35 && /^[A-Za-z0-9_-]+$/.test(language) ? language : 'und'
}

function languageLabel(language: string, title: string, index: number): string {
  if (title) return title
  const names: Record<string, string> = { por: 'Português', pt: 'Português', pob: 'Português (Brasil)', eng: 'Inglês', en: 'Inglês', spa: 'Espanhol', es: 'Espanhol', jpn: 'Japonês', ja: 'Japonês', fre: 'Francês', fra: 'Francês' }
  return names[language.toLowerCase()] ?? (language && language !== 'und' ? language.toUpperCase() : `Faixa ${index + 1}`)
}

export function TvPlayer({ roomId, title, subtitle, backdrop, badges = [], next, onRestart, onSourceFailed, onFalseDub, onSlowSource, onExit }: TvPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [room, setRoom] = useState<RoomInfo | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  // A sala sumiu com o filme pausado: OK abre outra no mesmo ponto.
  const [gone, setGone] = useState(false)
  const goneRef = useRef<() => void>(() => undefined)
  const recoveryRef = useRef(new Recovery())
  const [regionN, setRegionN] = useState<number | null>(null)
  // Onde o filme deve estar, em ms do filme inteiro (a regiao tocando pode
  // comecar no meio). Um salto para fora do que ja foi produzido fica aqui ate
  // a regiao nova existir.
  const wantRef = useRef(0)
  const [pendingSeek, setPendingSeek] = useState<number | null>(null)
  const [paused, setPaused] = useState(false)
  const [waiting, setWaiting] = useState(true)
  const [nowMs, setNowMs] = useState(0)
  const [overlay, setOverlay] = useState(true)
  const [menu, setMenu] = useState(false)
  const [audioTracks, setAudioTracks] = useState<Array<{ name: string; lang?: string }>>([])
  const [audioIndex, setAudioIndex] = useState(0)
  const [subIndex, setSubIndex] = useState<number | null>(null)
  const [cues, setCues] = useState<TvCue[]>([])
  const [rebuild, setRebuild] = useState(0)
  // Voltar escondeu a barra com o filme pausado (que normalmente a mantem).
  const [barHidden, setBarHidden] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const confirmTimer = useRef(0)
  const lastBack = useRef(-Infinity)
  const barVisibleRef = useRef(true)
  const statsRef = useRef(new PlaybackStats())
  const lastTellRef = useRef<() => void>(() => undefined)
  const overlayTimer = useRef(0)
  const subsChosen = useRef(false)

  // Montado com a posicao de retomada (Continuar): ela e um salto como outro
  // qualquer, espera a regiao que a contem.
  const builtRef = useRef(false)
  useEffect(() => {
    const at = takeResumeAt(roomId)
    wantRef.current = at
    if (at > 0) setPendingSeek(at)
  }, [roomId])

  // A sala: estado do preparo, regioes produzidas, faixas.
  useEffect(() => {
    let stop = false
    let timer = 0
    let misses = 0
    const openedAt = performance.now()
    const poll = async () => {
      // Sem limite, um pedido preso na rede que caiu seguraria todos os outros.
      const abort = new AbortController()
      const limit = window.setTimeout(() => abort.abort(), POLL_TIMEOUT_MS)
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { cache: 'no-store', signal: abort.signal })
        if (response.status === 404) { if (!stop) goneRef.current(); return }
        if (response.ok) {
          const info = await response.json() as RoomInfo
          if (!stop) {
            setRoom(info)
            if (info.status === 'failed' || info.status === 'error') setFailed(roomFailure(info.errorMessage))
            else if (deadSource(info, performance.now() - openedAt)) setFailed(roomFailure('stalled'))
          }
        }
        misses = 0
        if (!stop) setOffline(false)
      } catch {
        // Uma falha sozinha e so a rede piscando.
        misses += 1
        if (misses === 2 && !stop) setOffline(true)
      }
      finally { window.clearTimeout(limit) }
      if (!stop) timer = window.setTimeout(poll, POLL_MS)
    }
    void poll()
    return () => { stop = true; window.clearTimeout(timer) }
  }, [roomId])

  useEffect(() => subscribeUploadDone(roomId, (error) => {
    if (error) setFailed(lastUploadFailureDetail() ? 'Esta fonte não pôde ser convertida para a TV. Tente outra versão.' : 'Não foi possível preparar este título.')
  }), [roomId])

  const ready = room?.status === 'ready'
  // Falhou antes de o filme ficar pronto: a fonte (enxame morto, arquivo que
  // nao converte) e o problema, nao o titulo. Outra fonte, sem a pessoa agir.
  const everReadyRef = useRef(false)
  if (ready) everReadyRef.current = true
  const sourceFailedRef = useRef(onSourceFailed)
  sourceFailedRef.current = onSourceFailed
  useEffect(() => {
    if (failed && !everReadyRef.current) sourceFailedRef.current?.()
  }, [failed])
  const falseDubRef = useRef(onFalseDub)
  falseDubRef.current = onFalseDub
  const falseDub = isFalseDub(badges, audioTracks)
  useEffect(() => {
    if (falseDub) falseDubRef.current?.()
  }, [falseDub])
  const regions = room?.mediaRegions && room.mediaRegions.length > 0 ? room.mediaRegions : null
  const region = regions?.find((r) => r.n === regionN) ?? null
  const offsetMs = region ? region.startMs : (room?.mediaOffsetMs ?? 0)
  const durationMs = room?.durationMs ?? 0

  // Escolhe a regiao: a que contem onde a pessoa quer estar. Um salto ainda
  // nao produzido espera (o servidor ja foi avisado e produz a partir dali).
  useEffect(() => {
    if (!ready) return
    if (!regions) {
      setRegionN(null)
      // Sem mapa de regioes o video inteiro esta la: o salto e direto.
      if (pendingSeek !== null) {
        wantRef.current = pendingSeek
        if (videoRef.current && builtRef.current) videoRef.current.currentTime = pendingSeek / 1000
        setPendingSeek(null)
      }
      return
    }
    const target = pendingSeek ?? (videoRef.current && regionN !== null && builtRef.current ? videoRef.current.currentTime * 1000 + offsetMs : wantRef.current)
    if (pendingSeek !== null && !regions.some((r) => regionHolds(r, pendingSeek) && pendingSeek <= r.startMs + r.producedMs + 2_000)) return
    const next = regionFor(regions, target, regionN)
    if (next !== regionN) {
      wantRef.current = target
      setRegionN(next)
    }
    if (pendingSeek !== null) {
      const holder = regions.find((r) => r.n === next)
      if (holder && next === regionN && videoRef.current) videoRef.current.currentTime = Math.max(0, (pendingSeek - holder.startMs) / 1000)
      setPendingSeek(null)
    }
  }, [ready, regions, pendingSeek, regionN, offsetMs])

  const masterName = region ? `r${region.n}_master.m3u8` : 'master.m3u8'
  const mediaReload = reloadVersion(region, room?.mediaVersion)
  const generation = room?.mediaGeneration ?? 0
  const canBuild = ready && (!regions || region !== null)

  // O hls.js: reconstruido quando a regiao (ou a geracao da midia) muda.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !canBuild) return
    const source = `/media/${encodeURIComponent(roomId)}/hls/${masterName}?g=${generation}&v=${mediaReload}`
    const startPosition = Math.max(0, (wantRef.current - offsetMs) / 1000)
    let disposed = false
    builtRef.current = false
    setWaiting(true)
    const onLoaded = () => { builtRef.current = true }
    video.addEventListener('loadeddata', onLoaded)
    void import('hls.js').then(({ default: HlsClass }) => {
      if (disposed) return
      if (!HlsClass.isSupported()) {
        video.src = source
        video.currentTime = startPosition
        void video.play().catch(() => {})
        return
      }
      // Buffer pensado para 4K na TV: bastante a frente (os trechos chegam do
      // torrent em rajadas), pouco para tras (a memoria do MSE da TV e curta).
      const hls = new HlsClass({
        startPosition,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        maxBufferSize: 180 * 1000 * 1000,
        backBufferLength: 20,
        enableWorker: true,
        startFragPrefetch: true,
        nudgeMaxRetry: 10,
        // Uma qualidade so: medir banda antes de comecar e tempo perdido.
        testBandwidth: false,
        manifestLoadPolicy: patient(HlsClass.DefaultConfig.manifestLoadPolicy),
        playlistLoadPolicy: patient(HlsClass.DefaultConfig.playlistLoadPolicy),
        fragLoadPolicy: patient(HlsClass.DefaultConfig.fragLoadPolicy),
        // Buracos pequenos entre trechos (comuns em video copiado) sao
        // pulados em vez de travar; o vigia de travada reage mais cedo.
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 3,
        // O audio ja nasce na faixa certa. Trocar de faixa depois que o
        // video comecou era o que dessincronizava o audio na TV: o buffer de
        // audio e esvaziado e recarregado por cima do video ja tocando.
        ...(readTvSettings().language !== 'original' ? { audioPreference: { lang: 'por' } } : {}),
      })
      hlsRef.current = hls
      // Video pesado: a memoria da TV vai para o que ainda sera visto. Guardar
      // 20 s ja assistidos deixava so ~15 s a frente num 4K.
      const lighten = () => {
        bigRef.current = true
        hls.config.backBufferLength = HEAVY_BACK_BUFFER_S
      }
      bigRef.current = false
      hls.on(HlsClass.Events.BUFFER_APPENDING, (_event, data) => {
        if (data.type === 'video') statsRef.current.appending(performance.now())
      })
      hls.on(HlsClass.Events.BUFFER_APPENDED, (_event, data) => {
        if (data.type !== 'video') return
        statsRef.current.appended(performance.now())
        if (!bigRef.current && isHeavyVideo({ width: video.videoWidth, height: video.videoHeight })) lighten()
      })
      hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
        const tracks = hls.audioTracks
        setAudioTracks(tracks)
        const start = chooseAudio(tracks, hls.audioTrack, readTvSettings().language === 'original')
        if (start >= 0 && start !== hls.audioTrack) hls.audioTrack = start
        setAudioIndex(hls.audioTrack < 0 ? 0 : hls.audioTrack)
        // A lista nao diz o tamanho da imagem: sem a taxa, o 4K passava por leve.
        if (hls.levels.some(isHeavyVideo)) lighten()
        // Comeca so com folga no buffer: em 4K, tocar no primeiro trecho e
        // travar dois segundos depois.
        armGate(bigRef.current ? 8 : 3)
      })
      hls.on(HlsClass.Events.AUDIO_TRACK_SWITCHED, () => {
        setAudioIndex(hls.audioTrack)
        // Realinha audio e video depois de trocar a faixa (o Tizen deixa o
        // audio novo fora de passo ate um salto).
        window.setTimeout(() => realignRef.current(), 400)
      })
      // Os formatos de verdade, lidos do video (a lista nem sempre os traz). O
      // audio e o video podem chegar em avisos separados.
      const codecs: { video?: string; audio?: string } = {}
      hls.on(HlsClass.Events.BUFFER_CODECS, (_event, data) => {
        codecs.video = data.video?.codec ?? codecs.video
        codecs.audio = data.audio?.codec ?? codecs.audio
        statsRef.current.codecs = [codecs.video, codecs.audio].filter(Boolean).join(',')
      })
      hls.on(HlsClass.Events.FRAG_LOADED, (_event, data) => {
        recoveryRef.current.progress()
        const { total, loading } = data.frag.stats
        if (data.frag.type === 'main') statsRef.current.fragment(total, loading.end - loading.first)
      })
      hls.on(HlsClass.Events.ERROR, (_event, data) => {
        if (data.details === HlsClass.ErrorDetails.BUFFER_FULL_ERROR) {
          statsRef.current.noteBufferFull()
          // A memoria do video da TV encheu (1080p de taxa alta tambem
          // enche): o ja assistido sai para o que vem pela frente caber.
          if (!bigRef.current) lighten()
        }
        if (!data.fatal) return
        const again = () => { if (!disposed) { wantRef.current = absRef.current(); setRebuild((n) => n + 1) } }
        if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR) {
          const wait = recoveryRef.current.network(performance.now())
          if (wait === null) { setFailed('A conexão com o servidor do juntos caiu e não voltou. Confira se ele está ligado.'); return }
          // Sem a lista inicial, ou com o servidor dizendo que o arquivo nao
          // existe (a midia foi refeita), nao ha de onde continuar.
          const code = data.response?.code ?? 0
          const missing = code >= 400 && code < 500
          window.setTimeout(() => {
            if (disposed) return
            if (hls.levels.length > 0 && !missing) hls.startLoad()
            else again()
          }, wait)
          return
        }
        const errors = recoveryRef.current.video(performance.now())
        if (errors === 0) { setFailed('A reprodução parou. Tente de novo ou escolha outra versão.'); return }
        if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && errors <= MEDIA_SOFT_TRIES) hls.recoverMediaError()
        else window.setTimeout(again, 1_500)
      })
      hls.attachMedia(video)
      hls.loadSource(source)
    })
    return () => {
      disposed = true
      video.removeEventListener('loadeddata', onLoaded)
      builtRef.current = false
      hlsRef.current?.destroy()
      hlsRef.current = null
    }
    // offsetMs acompanha a regiao (masterName).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canBuild, roomId, masterName, generation, mediaReload, rebuild])

  // Legenda em portugues sozinha quando o audio nao e.
  const rawSubs = room?.mediaBaseUrl ? room.subtitleTracks : null
  const subtitleTracks: TrackInfo[] = useMemo(() => rawSubs ?? [], [rawSubs])
  useEffect(() => {
    if (subsChosen.current || !ready || audioTracks.length === 0 && subtitleTracks.length === 0) return
    subsChosen.current = true
    if (!readTvSettings().autoSubs) return
    const audio = audioTracks[audioIndex]
    if (audio && isPortuguese(audio.lang ?? '', audio.name)) return
    const pt = subtitleTracks.find((track) => isPortuguese(track.language, track.title))
    if (pt) setSubIndex(pt.index)
  }, [ready, audioTracks, audioIndex, subtitleTracks])

  const chosenSub = subtitleTracks.find((track) => track.index === subIndex) ?? null
  const subUrl = chosenSub && room?.mediaBaseUrl
    ? `${room.mediaBaseUrl}/subs/sub_${chosenSub.index}_${safeLanguage(chosenSub.language)}.vtt?g=${room.mediaGeneration}&s=${chosenSub.digest ?? room.subsVersion ?? 0}`
    : null
  useEffect(() => {
    if (!subUrl) { setCues([]); return }
    let stop = false
    fetch(subUrl, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((text) => { if (!stop) setCues(parseVtt(text)) }).catch(() => {})
    return () => { stop = true }
  }, [subUrl])

  // Relogio da tela + aviso ao servidor (a producao segue a posicao, e e o
  // sinal de que a sala ainda esta sendo vista).
  const absNow = useCallback(() => {
    const video = videoRef.current
    if (pendingSeek !== null) return pendingSeek
    if (!video || !canBuild || !builtRef.current) return wantRef.current
    return video.currentTime * 1000 + offsetMs
  }, [pendingSeek, canBuild, offsetMs])
  const absRef = useRef(absNow)
  absRef.current = absNow
  const durationRef = useRef(durationMs)
  durationRef.current = durationMs
  const videoDurationRef = useRef(0)
  const videoNow = videoRef.current
  if (videoNow && Number.isFinite(videoNow.duration) && videoNow.duration > 0 && !regions) videoDurationRef.current = videoNow.duration * 1000 + offsetMs
  const regionRef = useRef(region)
  regionRef.current = region
  // O ritmo do preparo no servidor, medido a cada resposta da sala.
  const paceRef = useRef(new ProductionPace())
  useEffect(() => { paceRef.current.note(performance.now(), region) }, [room, region])
  const slowRef = useRef(onSlowSource)
  slowRef.current = onSlowSource
  const switchedRef = useRef(false)
  const regionsRef = useRef(regions)
  regionsRef.current = regions
  const prefetchTimer = useRef(0)
  const userPausedRef = useRef(false)
  const restartRef = useRef(onRestart)
  restartRef.current = onRestart
  goneRef.current = () => {
    if (userPausedRef.current || document.visibilityState === 'hidden') {
      videoRef.current?.pause()
      setGone(true)
      return
    }
    restartRef.current(absRef.current())
  }

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNowMs(absRef.current())
      statsRef.current.sample(videoRef.current?.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0, barVisibleRef.current)
    }, 500)
    // A posicao vai para "Continuar assistindo" sempre - mesmo sem a duracao
    // da sala (a do proprio video serve), e ao sair, com o ponto exato.
    const save = () => notePosition(roomId, absRef.current(), durationRef.current || videoDurationRef.current)
    const paceTimer = window.setInterval(() => {
      const current = videoRef.current
      const frames = current?.getVideoPlaybackQuality?.().totalVideoFrames ?? 0
      const playing = !!current && !current.paused && !current.seeking && !current.ended && current.readyState >= 3 && !gateRef.current
      statsRef.current.paced(performance.now(), frames, playing)
    }, PACE_MS)
    let statsAt = performance.now()
    const tell = (last = false) => {
      const current = videoRef.current
      const due = (last || performance.now() - statsAt >= STATS_MS) && current && current.videoWidth > 0
      if (due) statsAt = performance.now()
      void reportPosition(roomId, absRef.current(), due ? statsRef.current.report(current, bufferedAhead(current)) : undefined)
      save()
    }
    tell()
    lastTellRef.current = () => tell(true)
    const report = window.setInterval(() => tell(), REPORT_MS)
    // Home ou desligar a TV nao passam pela saida do player: sem isto, o
    // "Continuar" voltaria ate 5s antes. Pausar e avancar tambem gravam.
    const onHide = () => { if (document.visibilityState === 'hidden') save() }
    const onPause = () => { if (userPausedRef.current) save() }
    const video = videoRef.current
    video?.addEventListener('pause', onPause)
    video?.addEventListener('seeked', save)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', save)
    return () => {
      video?.removeEventListener('pause', onPause)
      video?.removeEventListener('seeked', save)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', save)
      window.clearInterval(tick)
      window.clearInterval(report)
      window.clearInterval(paceTimer)
      leaveRoom(roomId)
    }
  }, [roomId])
  // A ultima gravacao, ao sair. Tem de ser na fase de layout: quando a limpeza
  // dos outros efeitos roda, o <video> ja saiu e o hls.js ja foi desfeito, e
  // a posicao lida era a do COMECO da sessao - gravada por cima da certa.
  useLayoutEffect(() => () => lastTellRef.current(), [roomId])

  // Re-buffer com meta: quando o video engasga, pausa e so volta com alguns
  // segundos guardados. Tocar-parar-tocar a cada trecho e o que faz o 4K
  // parecer travado mesmo com a rede dando conta na media.
  const bigRef = useRef(false)
  // patient: a parada foi falta de video; a espera tambem junta o que falta
  // para o resto tocar sem parar de novo, no ritmo em que a fonte chega.
  const gateRef = useRef<{ goal: number; since: number; patient: boolean } | null>(null)
  const [catchUp, setCatchUp] = useState<string | null>(null)
  const armGate = useCallback((goal: number, patient = false) => {
    gateRef.current = { goal, since: performance.now(), patient }
    setWaiting(true)
    const video = videoRef.current
    if (video && !video.paused) video.pause()
  }, [])
  useEffect(() => {
    const timer = window.setInterval(() => {
      const gate = gateRef.current
      const video = videoRef.current
      if (!gate || !video || userPausedRef.current) return
      const ahead = bufferedAhead(video)
      // Com o filme ainda sendo preparado, video.duration e so o fim do que ja
      // ficou pronto: tratar isso como o fim do filme abria a espera na hora.
      const details = hlsRef.current?.latestLevelDetails
      const complete = hlsRef.current ? details?.live === false : Number.isFinite(video.duration)
      const nearEnd = (complete && video.duration - video.currentTime < gate.goal + 1)
        || (durationRef.current > 0 && durationRef.current - absRef.current() < (gate.goal + 1) * 1000)
      const waited = performance.now() - gate.since
      let leadOk = true
      if (gate.patient) {
        const at = absRef.current()
        const rate = paceRef.current.rate()
        const need = leadNeeded(rate, durationRef.current > 0 ? durationRef.current - at : Infinity)
        const lead = leadOf(regionRef.current, at)
        leadOk = lead >= need
        const left = Math.min(waitMs(rate, lead, need), MAX_LEAD_WAIT_MS - waited)
        setCatchUp(need > 0 && !leadOk ? formatWait(left) : null)
      }
      if ((ahead >= gate.goal && leadOk) || nearEnd || waited > (gate.patient ? MAX_LEAD_WAIT_MS : 25_000)) {
        gateRef.current = null
        setCatchUp(null)
        setWaiting(false)
        void video.play().catch((error: unknown) => {
          // Um novo engasgo, ou o video sendo refeito, interrompe o play: isso
          // nao e uma pausa de quem assiste, e o filme volta sozinho.
          if (error instanceof DOMException && error.name === 'AbortError') {
            if (!gateRef.current && !userPausedRef.current) armGate(gate.goal, gate.patient)
            return
          }
          // Se o navegador recusar tocar sozinho, mostra como pausado (OK toca).
          userPausedRef.current = true
          setPaused(true)
        })
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [armGate])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onWait = () => {
      if (gateRef.current || userPausedRef.current || !builtRef.current || video.seeking) { setWaiting(true); return }
      // Com video guardado a frente, quem engasgou foi a TV. Pausar para
      // juntar mais nao ajuda: so transforma um soluco numa parada visivel.
      if (statsRef.current.stalled(bufferedAhead(video))) { setWaiting(true); return }
      // Faltou video porque a fonte chega devagar demais: esperar nao basta,
      // uma versao mais leve toca deste ponto.
      const lighter = slowRef.current
      const at = absRef.current()
      const remaining = durationRef.current > 0 ? durationRef.current - at : Infinity
      if (lighter && !switchedRef.current && shouldSwitch(paceRef.current.rate(), remaining, leadOf(regionRef.current, at))) {
        switchedRef.current = true
        setWaiting(true)
        video.pause()
        window.setTimeout(() => lighter(at), 0)
        return
      }
      armGate(bigRef.current ? 12 : 5, true)
    }
    const onPlay = () => { setWaiting(false); userPausedRef.current = false; setPaused(false) }
    const onPause = () => { if (userPausedRef.current) setPaused(true) }
    const onEnded = () => { if (nextRef.current) nextRef.current.play() }
    video.addEventListener('waiting', onWait)
    video.addEventListener('playing', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('ended', onEnded)
    return () => {
      video.removeEventListener('waiting', onWait)
      video.removeEventListener('playing', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('ended', onEnded)
    }
  }, [armGate])

  const nextRef = useRef(next)
  nextRef.current = next

  // --- Controles (estilo Netflix) -------------------------------------------
  // Duas zonas: a barra (setas = arrastar o tempo) e os botoes abaixo dela.
  const [zone, setZone] = useState<'bar' | 'buttons'>('bar')
  const [scrub, setScrub] = useState<number | null>(null)
  const scrubRef = useRef<number | null>(null)
  scrubRef.current = scrub
  const scrubTimer = useRef(0)
  const scrubPresses = useRef({ count: 0, at: 0 })
  const barRef = useRef<HTMLDivElement>(null)
  const buttonsRef = useRef<HTMLDivElement>(null)

  const poke = useCallback(() => {
    setOverlay(true)
    setBarHidden(false)
    setConfirmExit(false)
    window.clearTimeout(overlayTimer.current)
    overlayTimer.current = window.setTimeout(() => {
      if (scrubRef.current !== null) return
      setOverlay(false)
      setZone('bar')
    }, OVERLAY_MS)
  }, [])
  useEffect(() => { poke() }, [poke])

  const seekTo = useCallback((targetMs: number) => {
    const video = videoRef.current
    const end = durationRef.current > 0 ? durationRef.current - 2_000 : Infinity
    const target = Math.max(0, Math.min(targetMs, end))
    if (!video) return
    if (!regions) { video.currentTime = target / 1000; return }
    if (region && target >= region.startMs - REGION_BEHIND_MS && target <= region.startMs + region.producedMs) {
      video.currentTime = Math.max(0, (target - region.startMs) / 1000)
      return
    }
    wantRef.current = target
    setPendingSeek(target)
    setWaiting(true)
    void reportPosition(roomId, target)
  }, [regions, region, roomId])

  const commitScrub = useCallback(() => {
    window.clearTimeout(scrubTimer.current)
    const target = scrubRef.current
    setScrub(null)
    scrubPresses.current = { count: 0, at: 0 }
    if (target !== null) seekTo(target)
  }, [seekTo])

  /** Cada toque anda mais quando a seta fica apertada: 10s, 30s, 1min, 2min. */
  const nudge = useCallback((sign: 1 | -1) => {
    const now = performance.now()
    const presses = scrubPresses.current
    presses.count = now - presses.at < 650 ? presses.count + 1 : 0
    presses.at = now
    const step = presses.count < 4 ? 10_000 : presses.count < 10 ? 30_000 : presses.count < 18 ? 60_000 : 120_000
    const from = scrubRef.current ?? absRef.current()
    const end = durationRef.current > 0 ? durationRef.current - 2_000 : Infinity
    setScrub(Math.max(0, Math.min(end, from + sign * step)))
    window.clearTimeout(scrubTimer.current)
    scrubTimer.current = window.setTimeout(commitScrub, SCRUB_COMMIT_MS)
    // Pre-busca: parado ~0,35s num ponto fora do que ja foi preparado, o
    // servidor ja comeca a baixar e preparar dali antes do OK.
    window.clearTimeout(prefetchTimer.current)
    prefetchTimer.current = window.setTimeout(() => {
      const target = scrubRef.current
      const r = regionRef.current
      if (target === null || !regionsRef.current) return
      if (r && target >= r.startMs && target <= r.startMs + r.producedMs) return
      void reportPosition(roomId, target)
    }, 350)
  }, [commitScrub, roomId])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      userPausedRef.current = false
      setPaused(false)
      if (!gateRef.current) void video.play().catch(() => {})
    } else {
      userPausedRef.current = true
      video.pause()
    }
  }, [])

  /** Um salto minimo no mesmo ponto: o navegador refaz o encaixe de audio e video. */
  const realign = useCallback(() => {
    const video = videoRef.current
    if (!video || !builtRef.current || video.readyState < 2) return
    video.currentTime = Math.max(0, video.currentTime - 0.05)
  }, [])
  const realignRef = useRef(realign)
  realignRef.current = realign

  const pickAudio = (index: number) => {
    if (hlsRef.current) hlsRef.current.audioTrack = index
    setAudioIndex(index)
  }

  const exitRef = useRef(onExit)
  exitRef.current = onExit
  useEffect(() => {
    if (menu) focusFirst(document.querySelector('.tvp-menu') ?? document)
    else if (zone === 'buttons' && buttonsRef.current) focusFirst(buttonsRef.current)
    else barRef.current?.focus({ preventScroll: true })
  }, [menu, zone])

  // Proximo episodio: contagem nos ultimos segundos, como nas plataformas.
  const [nextDismissed, setNextDismissed] = useState(false)
  const remainingS = durationMs > 0 ? Math.max(0, Math.round((durationMs - nowMs) / 1000)) : Infinity
  const offerNext = Boolean(next) && !nextDismissed && ready && remainingS <= 25 + NEXT_COUNTDOWN_S && nowMs > 60_000
  const countdown = offerNext ? Math.max(0, Math.min(NEXT_COUNTDOWN_S, remainingS - 25 + NEXT_COUNTDOWN_S)) : NEXT_COUNTDOWN_S
  useEffect(() => {
    if (offerNext && countdown <= 0 && !userPausedRef.current) nextRef.current?.play()
  }, [offerNext, countdown])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const k = event.key
      if (isKey(event, KEY.back)) {
        event.preventDefault()
        const now = performance.now()
        const same = isSamePress(event, now, lastBack.current)
        lastBack.current = now
        if (same) return
        switch (backAction({
          noVideo: !ready || failed !== null || gone, menu, scrubbing: scrubRef.current !== null, offerNext,
          barVisible: barVisibleRef.current, confirming: confirmExit,
        })) {
          case 'close-menu': setMenu(false); return
          case 'cancel-scrub': window.clearTimeout(scrubTimer.current); setScrub(null); return
          case 'dismiss-next': setNextDismissed(true); return
          case 'hide-bar':
            window.clearTimeout(overlayTimer.current)
            setOverlay(false)
            setBarHidden(true)
            setZone('bar')
            return
          case 'ask':
            setConfirmExit(true)
            window.clearTimeout(confirmTimer.current)
            confirmTimer.current = window.setTimeout(() => setConfirmExit(false), EXIT_CONFIRM_MS)
            return
          default: exitRef.current()
        }
        return
      }
      if (gone) {
        if (k === 'Enter' || isKey(event, KEY.playPause) || isKey(event, KEY.play)) { event.preventDefault(); restartRef.current(absRef.current()) }
        return
      }
      if (menu) {
        if (k.startsWith('Arrow')) {
          event.preventDefault()
          move(k.slice(5).toLowerCase() as 'up')
        }
        return
      }
      poke()
      if (isKey(event, KEY.playPause)) { event.preventDefault(); togglePlay(); return }
      if (isKey(event, KEY.play)) { if (videoRef.current?.paused) togglePlay(); return }
      if (isKey(event, KEY.pause)) { if (!videoRef.current?.paused) togglePlay(); return }
      if (isKey(event, KEY.stop)) { exitRef.current(); return }
      if (isKey(event, KEY.forward)) { nudge(1); nudge(1); return }
      if (isKey(event, KEY.rewind)) { nudge(-1); nudge(-1); return }
      if (offerNext && k === 'Enter' && zone === 'bar' && scrubRef.current === null) { event.preventDefault(); nextRef.current?.play(); return }
      if (zone === 'buttons') {
        if (k === 'ArrowUp') { event.preventDefault(); setZone('bar'); return }
        if (k === 'ArrowLeft' || k === 'ArrowRight') { event.preventDefault(); move(k === 'ArrowLeft' ? 'left' : 'right'); return }
        if (k === 'ArrowDown') { event.preventDefault(); return }
        return // Enter: o botao focado responde sozinho
      }
      if (k === 'ArrowRight' || k === 'ArrowLeft') { event.preventDefault(); nudge(k === 'ArrowRight' ? 1 : -1); return }
      if (k === 'Enter') {
        event.preventDefault()
        if (scrubRef.current !== null) commitScrub()
        else togglePlay()
        return
      }
      if (k === 'ArrowDown') { event.preventDefault(); if (overlay) setZone('buttons'); return }
      if (k === 'ArrowUp') { event.preventDefault(); if (overlay) setMenu(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, overlay, zone, offerNext, confirmExit, ready, failed, gone, poke, nudge, commitScrub, togglePlay])
  useEffect(() => () => window.clearTimeout(confirmTimer.current), [])

  const preparing = !ready && !failed && !gone
  const pct = (ms: number) => (durationMs > 0 ? Math.max(0, Math.min(100, (ms / durationMs) * 100)) : 0)
  const producedStart = region ? region.startMs : 0
  const producedEnd = region ? region.startMs + region.producedMs : durationMs
  const video = videoRef.current
  const bufferedEnd = video && builtRef.current ? nowMs + bufferedAhead(video) * 1000 : nowMs
  const shownAt = scrub ?? nowMs
  const caption = subIndex !== null ? cueAt(cues, nowMs / 1000) : ''
  const visible = overlay || (paused && !barHidden) || menu || scrub !== null
  barVisibleRef.current = visible

  return (
    <div className="tvp" data-layer-top>
      <video ref={videoRef} className="tvp-video" playsInline />
      {preparing || failed || gone ? (
        <div className="tvp-gate">
          <Backdrop src={backdrop} className="tvp-gate-art" />
          <div className="tvp-gate-shade" />
          <div className="tvp-gate-body">
            <h1>{title}</h1>
            {subtitle ? <p className="tvp-gate-sub">{subtitle}</p> : null}
            {failed ? (
              <>
                <p className="tvp-gate-error">{failed}</p>
                <p className="tvp-hint">Aperte Voltar para escolher outro título.</p>
              </>
            ) : gone ? (
              <>
                <p className="tv-starting-stage">Parado em {formatClock(absRef.current())}</p>
                <p className="tvp-hint">Aperte OK para continuar deste ponto ou Voltar para sair.</p>
              </>
            ) : (
              <>
                <div className="tv-progress"><span /></div>
                <p className="tv-starting-stage">Preparando o vídeo para a TV…</p>
                <p className="tvp-hint">Aperte Voltar para cancelar</p>
              </>
            )}
          </div>
        </div>
      ) : null}
      {ready && (waiting || pendingSeek !== null) && !failed && !gone && !userPausedRef.current ? <div className="tvp-buffer"><div className="tv-spinner" />{catchUp !== null ? <p className="tvp-buffer-note">A fonte está chegando devagar. Juntando o filme para não parar de novo · {catchUp}</p> : null}</div> : null}
      {offline && ready && !failed && !gone ? <div className="tv-offline" role="status">Sem conexão com o servidor do juntos. O filme continua quando ela voltar.</div> : null}
      {confirmExit && ready && !failed && !gone ? <div className="tvp-exit-hint" role="status">Aperte Voltar de novo para sair</div> : null}
      {caption ? <div className={`tvp-caption${visible ? ' is-raised' : ''}`}>{caption.split('\n').map((line, i) => <span key={i}>{line}</span>)}</div> : null}
      {ready && !failed && !gone ? (
        <div className={`tvp-overlay${visible ? ' is-shown' : ''}`}>
          <div className="tvp-top">
            <div className="tvp-title">{title}</div>
            {subtitle ? <div className="tvp-subtitle">{subtitle}</div> : null}
            {badges.length ? <div className="tvp-badges">{honestBadges(badges, audioTracks).map((badge) => <span key={badge}>{badge}</span>)}</div> : null}
          </div>
          {paused && !menu && scrub === null ? <div className="tvp-center"><Icon name="pause" size={84} /></div> : null}
          <div className="tvp-bottom">
            <div className={`tvp-bar-row${zone === 'bar' ? ' is-active' : ''}`}>
              <div className="tvp-bar" ref={barRef} tabIndex={-1}>
                <div className="tvp-bar-produced" style={{ left: `${pct(producedStart)}%`, width: `${Math.max(0, pct(producedEnd) - pct(producedStart))}%` }} />
                <div className="tvp-bar-buffered" style={{ left: `${pct(nowMs)}%`, width: `${Math.max(0, pct(bufferedEnd) - pct(nowMs))}%` }} />
                <div className="tvp-bar-fill" style={{ width: `${pct(nowMs)}%` }} />
                {scrub !== null ? <div className="tvp-bar-ghost" style={{ left: `${Math.min(pct(scrub), pct(nowMs))}%`, width: `${Math.abs(pct(scrub) - pct(nowMs))}%` }} /> : null}
                <div className={`tvp-bar-knob${scrub !== null ? ' is-scrubbing' : ''}`} style={{ left: `${pct(shownAt)}%` }}>
                  {scrub !== null ? <span className="tvp-bubble">{formatClock(scrub)}<small>{scrub >= nowMs ? '+' : '−'}{formatClock(Math.abs(scrub - nowMs))}</small></span> : null}
                </div>
              </div>
              <span className="tvp-remaining">{durationMs > 0 ? formatClock(Math.max(0, durationMs - shownAt)) : formatClock(shownAt)}</span>
            </div>
            {!menu ? (
              <div className="tvp-controls" data-row ref={buttonsRef}>
                <button type="button" data-focus className="tvp-ctl" onClick={togglePlay}><Icon name={paused ? 'play' : 'pause'} size={34} /><span>{paused ? 'Continuar' : 'Pausar'}</span></button>
                <button type="button" data-focus className="tvp-ctl" onClick={() => seekTo(absRef.current() - 10_000)}><Icon name="back10" size={34} /><span>10s</span></button>
                <button type="button" data-focus className="tvp-ctl" onClick={() => seekTo(absRef.current() + 10_000)}><Icon name="fwd10" size={34} /><span>10s</span></button>
                <button type="button" data-focus className="tvp-ctl" onClick={() => setMenu(true)}><Icon name="subs" size={34} /><span>Áudio e legendas</span></button>
                {next ? <button type="button" data-focus className="tvp-ctl" onClick={next.play}><Icon name="next" size={34} /><span>Próximo episódio</span></button> : null}
                <button type="button" data-focus className="tvp-ctl" onClick={() => seekTo(0)}><Icon name="restart" size={34} /><span>Do início</span></button>
              </div>
            ) : null}
            {zone === 'bar' && !menu ? <div className="tvp-keys">◀ ▶ avançar e voltar (segure para ir mais rápido) · OK pausa · ▼ opções · ▲ áudio e legendas</div> : null}
          </div>
        </div>
      ) : null}
      {offerNext && next ? (
        <div className="tvp-next">
          <span className="tvp-next-label">Próximo episódio</span>
          <strong>{next.label}</strong>
          <span className="tvp-next-bar"><span style={{ width: `${((NEXT_COUNTDOWN_S - countdown) / NEXT_COUNTDOWN_S) * 100}%` }} /></span>
          <span className="tvp-next-hint">OK assiste agora · Voltar continua neste</span>
        </div>
      ) : null}
      {menu ? (
        <div className="tvp-menu">
          <div className="tvp-menu-col">
            <h2>Áudio</h2>
            {audioTracks.length === 0 ? <p className="tvp-hint">Faixa única</p> : audioTracks.map((track, index) => (
              <button key={index} type="button" data-focus data-autofocus={index === audioIndex ? true : undefined} className={`tvp-option${index === audioIndex ? ' is-on' : ''}`} onClick={() => pickAudio(index)}>
                {languageLabel(track.lang ?? '', track.name, index)}
              </button>
            ))}
          </div>
          <div className="tvp-menu-col">
            <h2>Sincronia</h2>
            <button type="button" data-focus className="tvp-option" onClick={() => { realign(); setMenu(false) }}>Ressincronizar áudio</button>
            <p className="tvp-hint tvp-menu-note">Use se a voz estiver adiantada ou atrasada em relação à imagem.</p>
          </div>
          <div className="tvp-menu-col">
            <h2>Legendas</h2>
            <button type="button" data-focus className={`tvp-option${subIndex === null ? ' is-on' : ''}`} onClick={() => setSubIndex(null)}>Desligadas</button>
            {subtitleTracks.map((track, index) => (
              <button key={track.index} type="button" data-focus className={`tvp-option${track.index === subIndex ? ' is-on' : ''}`} onClick={() => setSubIndex(track.index)}>
                {languageLabel(track.language, track.title, index)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Segundos ja guardados a frente da posicao atual. */
function bufferedAhead(video: HTMLVideoElement): number {
  const t = video.currentTime
  const ranges = video.buffered
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges.start(i) <= t + 0.3 && ranges.end(i) > t) return ranges.end(i) - t
  }
  return 0
}
