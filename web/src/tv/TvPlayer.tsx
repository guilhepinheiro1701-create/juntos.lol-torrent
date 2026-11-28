import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type Hls from 'hls.js'
import { leaveRoom, reportPosition } from '../remoteTorrent'
import { formatClock, notePosition, takeResumeAt } from '../recents'
import { REGION_BEHIND_MS, regionFor, regionHolds, reloadVersion } from '../player/regions'
import type { RoomInfo, TrackInfo } from '../types'
import { lastUploadFailureDetail, subscribeUploadDone } from '../upload'
import { KEY, focusFirst, isKey, move } from './focus'
import { readTvSettings } from './settings'
import { cueAt, parseVtt, type TvCue } from './vtt'

interface TvPlayerProps {
  roomId: string
  title: string
  subtitle?: string
  backdrop?: string
  onExit: () => void
}

const POLL_MS = 2_000
const REPORT_MS = 5_000
const OVERLAY_MS = 4_500
const SEEK_STEP_MS = 10_000

const isPortuguese = (language: string, title = '') => /^(pt|por|pob)/i.test(language) || /portugu|brasil|brazil/i.test(title)

function safeLanguage(language: string): string {
  return language && language.length <= 35 && /^[A-Za-z0-9_-]+$/.test(language) ? language : 'und'
}

function languageLabel(language: string, title: string, index: number): string {
  if (title) return title
  const names: Record<string, string> = { por: 'Português', pt: 'Português', pob: 'Português (Brasil)', eng: 'Inglês', en: 'Inglês', spa: 'Espanhol', es: 'Espanhol', jpn: 'Japonês', ja: 'Japonês', fre: 'Francês', fra: 'Francês' }
  return names[language.toLowerCase()] ?? (language && language !== 'und' ? language.toUpperCase() : `Faixa ${index + 1}`)
}

export function TvPlayer({ roomId, title, subtitle, backdrop, onExit }: TvPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [room, setRoom] = useState<RoomInfo | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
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
    const poll = async () => {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { cache: 'no-store' })
        if (response.status === 404) { if (!stop) setFailed('A sessão terminou.'); return }
        if (response.ok) {
          const info = await response.json() as RoomInfo
          if (!stop) {
            setRoom(info)
            if (info.status === 'failed' || info.status === 'error') setFailed(info.errorMessage || 'Não foi possível preparar este título.')
          }
        }
      } catch {}
      if (!stop) timer = window.setTimeout(poll, POLL_MS)
    }
    void poll()
    return () => { stop = true; window.clearTimeout(timer) }
  }, [roomId])

  useEffect(() => subscribeUploadDone(roomId, (error) => {
    if (error) setFailed(lastUploadFailureDetail() ? 'Esta fonte não pôde ser convertida para a TV. Tente outra versão.' : 'Não foi possível preparar este título.')
  }), [roomId])

  const ready = room?.status === 'ready'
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
    let recoveries = 0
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
      const hls = new HlsClass({ startPosition, maxBufferLength: 30, maxBufferSize: 60 * 1000 * 1000, backBufferLength: 30 })
      hlsRef.current = hls
      hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
        const tracks = hls.audioTracks
        setAudioTracks(tracks)
        const settings = readTvSettings()
        if (settings.language !== 'original') {
          const pt = tracks.findIndex((track) => isPortuguese(track.lang ?? '', track.name))
          if (pt >= 0 && pt !== hls.audioTrack) hls.audioTrack = pt
        }
        setAudioIndex(hls.audioTrack < 0 ? 0 : hls.audioTrack)
        void video.play().catch(() => setPaused(true))
      })
      hls.on(HlsClass.Events.AUDIO_TRACK_SWITCHED, () => setAudioIndex(hls.audioTrack))
      hls.on(HlsClass.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && recoveries < 6) { recoveries += 1; window.setTimeout(() => hls.startLoad(), 1_000); return }
        if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && recoveries < 6) { recoveries += 1; hls.recoverMediaError(); return }
        if (recoveries < 8) { recoveries += 1; wantRef.current = absRef.current(); window.setTimeout(() => setRebuild((n) => n + 1), 1_500); return }
        setFailed('A reprodução parou. Tente de novo ou escolha outra versão.')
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

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(absRef.current()), 500)
    const tell = () => {
      const at = absRef.current()
      void reportPosition(roomId, at)
      if (durationRef.current > 0) notePosition(roomId, at, durationRef.current)
    }
    tell()
    const report = window.setInterval(tell, REPORT_MS)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(report)
      tell()
      leaveRoom(roomId)
    }
  }, [roomId])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onWait = () => setWaiting(true)
    const onPlay = () => { setWaiting(false); setPaused(false) }
    const onPause = () => setPaused(true)
    video.addEventListener('waiting', onWait)
    video.addEventListener('playing', onPlay)
    video.addEventListener('pause', onPause)
    const onCan = () => setWaiting(false)
    video.addEventListener('canplay', onCan)
    return () => {
      video.removeEventListener('canplay', onCan)
      video.removeEventListener('waiting', onWait)
      video.removeEventListener('playing', onPlay)
      video.removeEventListener('pause', onPause)
    }
  }, [])

  const poke = useCallback(() => {
    setOverlay(true)
    window.clearTimeout(overlayTimer.current)
    overlayTimer.current = window.setTimeout(() => setOverlay(false), OVERLAY_MS)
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

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }, [])

  const pickAudio = (index: number) => {
    if (hlsRef.current) hlsRef.current.audioTrack = index
    setAudioIndex(index)
  }

  const exitRef = useRef(onExit)
  exitRef.current = onExit
  useEffect(() => {
    if (menu) focusFirst(document.querySelector('.tvp-menu') ?? document)
  }, [menu])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const k = event.key
      if (isKey(event, KEY.back)) {
        event.preventDefault()
        if (menu) { setMenu(false); return }
        exitRef.current()
        return
      }
      if (menu) {
        if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
          event.preventDefault()
          move(k.slice(5).toLowerCase() as 'up')
        }
        return
      }
      poke()
      if (k === 'Enter' || isKey(event, KEY.playPause)) { event.preventDefault(); togglePlay(); return }
      if (isKey(event, KEY.play)) { void videoRef.current?.play().catch(() => {}); return }
      if (isKey(event, KEY.pause)) { videoRef.current?.pause(); return }
      if (isKey(event, KEY.stop)) { exitRef.current(); return }
      if (k === 'ArrowRight' || isKey(event, KEY.forward)) { event.preventDefault(); seekTo(absRef.current() + (isKey(event, KEY.forward) ? 30_000 : SEEK_STEP_MS)); return }
      if (k === 'ArrowLeft' || isKey(event, KEY.rewind)) { event.preventDefault(); seekTo(absRef.current() - (isKey(event, KEY.rewind) ? 30_000 : SEEK_STEP_MS)); return }
      if (k === 'ArrowUp' || k === 'ArrowDown') { event.preventDefault(); if (overlay) setMenu(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, overlay, poke, seekTo, togglePlay])

  const preparing = !ready && !failed
  const pct = durationMs > 0 ? Math.min(100, (nowMs / durationMs) * 100) : 0
  const producedEnd = region ? region.startMs + region.producedMs : 0
  const producedPct = durationMs > 0 && region ? Math.min(100, (producedEnd / durationMs) * 100) : 0
  const regionStartPct = durationMs > 0 && region ? (region.startMs / durationMs) * 100 : 0
  const caption = subIndex !== null ? cueAt(cues, nowMs / 1000) : ''

  return (
    <div className="tvp" data-layer-top>
      <video ref={videoRef} className="tvp-video" playsInline />
      {preparing || failed ? (
        <div className="tvp-gate">
          {backdrop ? <img className="tvp-gate-art" src={backdrop} alt="" /> : null}
          <div className="tvp-gate-shade" />
          <div className="tvp-gate-body">
            <h1>{title}</h1>
            {subtitle ? <p className="tvp-gate-sub">{subtitle}</p> : null}
            {failed ? (
              <>
                <p className="tvp-gate-error">{failed}</p>
                <p className="tvp-hint">Aperte Voltar para escolher outro título.</p>
              </>
            ) : (
              <>
                <div className="tv-spinner" />
                <p className="tvp-hint">Preparando o vídeo para a TV…</p>
              </>
            )}
          </div>
        </div>
      ) : null}
      {ready && (waiting || pendingSeek !== null) && !failed ? <div className="tvp-buffer"><div className="tv-spinner" /></div> : null}
      {caption ? <div className={`tvp-caption${overlay ? ' is-raised' : ''}`}>{caption.split('\n').map((line, i) => <span key={i}>{line}</span>)}</div> : null}
      {ready && !failed ? (
        <div className={`tvp-overlay${overlay || paused || menu ? ' is-shown' : ''}`}>
          <div className="tvp-top">
            <div className="tvp-title">{title}</div>
            {subtitle ? <div className="tvp-subtitle">{subtitle}</div> : null}
          </div>
          {paused && !menu ? <div className="tvp-center"><span className="tvp-bigicon">❚❚</span></div> : null}
          <div className="tvp-bottom">
            <div className="tvp-bar">
              <div className="tvp-bar-produced" style={{ left: `${regionStartPct}%`, width: `${Math.max(0, producedPct - regionStartPct)}%` }} />
              <div className="tvp-bar-fill" style={{ width: `${pct}%` }} />
              <div className="tvp-bar-knob" style={{ left: `${pct}%` }} />
            </div>
            <div className="tvp-times">
              <span>{formatClock(nowMs)}</span>
              <span className="tvp-keys">◀ ▶ 10s · OK pausa · ▲ áudio e legenda</span>
              <span>{durationMs > 0 ? `-${formatClock(Math.max(0, durationMs - nowMs))}` : ''}</span>
            </div>
          </div>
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
