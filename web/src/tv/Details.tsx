import { useEffect, useMemo, useRef, useState } from 'react'
import { ratingTone, useAgeRating } from '../catalog/ageRating'
import type { CatalogMeta, MetaDetail, MetaVideo } from '../catalog/tmdb'
import { toggleList, useInList } from '../myList'
import { episodeLabel, forgetRecent, isFinished, recentFor, subscribeRecents } from '../recents'
import type { TitlePick } from '../catalog/MetaDetails'
import { prefetchSources } from './start'
import { meta as loadMeta } from './data'
import { focusElement, focusFirst } from './focus'
import { Backdrop } from './Backdrop'
import { readBrief } from './saved'
import { Icon, Img, Row, Spinner, TitleArt } from './ui'
import { Ambient } from './Ambient'
import { sized } from './art'
import { ambientOf, backdropOf, remainingLabel } from './media'

export interface DetailsProps {
  item: CatalogMeta
  active: boolean
  onPlay: (detail: MetaDetail, video: MetaVideo | undefined, resumeAtMs: number, preferred?: TitlePick) => void
  onTrailer: (ytId: string) => void
}

function useRecent(detail: MetaDetail | null) {
  const [, bump] = useState(0)
  useEffect(() => subscribeRecents(() => bump((n) => n + 1)), [])
  return detail ? recentFor(detail.type, [detail.imdbId, detail.id]) : null
}

export function Details({ item, active, onPlay, onTrailer }: DetailsProps) {
  const [detail, setDetail] = useState<MetaDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const [season, setSeason] = useState<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const saved = useInList(item.type, item.id)
  const rating = useAgeRating(item.type, detail?.imdbId)
  const recent = useRecent(detail)

  useEffect(() => {
    let live = true
    setDetail(null)
    setFailed(false)
    void loadMeta(item.type, item.id).then((value) => {
      if (!live) return
      if (value) setDetail(value)
      else setFailed(true)
    })
    return () => { live = false }
  }, [item.type, item.id])

  const seasons = useMemo(() => {
    const set = new Set((detail?.videos ?? []).map((video) => video.season))
    const list = Array.from(set).filter((n) => n > 0).sort((a, b) => a - b)
    if (set.has(0)) list.push(0)
    return list
  }, [detail])

  useEffect(() => {
    if (!detail || seasons.length === 0) return
    setSeason((current) => current ?? (recent?.season && seasons.includes(recent.season) ? recent.season : seasons[0]))
  }, [detail, seasons, recent])

  const episodes = useMemo(() => (detail?.videos ?? [])
    .filter((video) => video.season === season)
    .sort((a, b) => a.episode - b.episode), [detail, season])

  const resumable = recent && !isFinished(recent) && recent.positionMs > 30_000 ? recent : null
  const resumeVideo = resumable && detail?.type === 'series'
    ? detail.videos.find((video) => video.season === resumable.season && video.episode === resumable.episode)
    : undefined
  const firstVideo = useMemo(() => {
    const videos = (detail?.videos ?? []).filter((video) => video.season > 0)
    return videos.sort((a, b) => a.season - b.season || a.episode - b.episode)[0]
  }, [detail])
  // Depois de um episodio terminado, "Assistir" oferece o seguinte.
  const nextVideo = useMemo(() => {
    if (!detail || detail.type !== 'series' || !recent || !isFinished(recent)) return undefined
    const sorted = detail.videos.filter((v) => v.season > 0).sort((a, b) => a.season - b.season || a.episode - b.episode)
    const at = sorted.findIndex((v) => v.season === recent.season && v.episode === recent.episode)
    return at >= 0 ? sorted[at + 1] : undefined
  }, [detail, recent])

  const focused = useRef(false)
  useEffect(() => {
    if (!active || !detail || focused.current) return
    focused.current = true
    const root = rootRef.current
    if (root) window.setTimeout(() => focusFirst(root), 30)
  }, [active, detail])

  const pickSeason = (n: number) => {
    setSeason(n)
    window.setTimeout(() => {
      const first = rootRef.current?.querySelector<HTMLElement>('.tv-episodes [data-focus]')
      if (first) focusElement(first)
    }, 50)
  }

  // O que ja se sabe do titulo aparece na hora; o resto chega com os detalhes.
  const known = detail ?? readBrief(item.type, item.id)
  const art = backdropOf({ background: known?.background || item.background, poster: item.poster })
  const year = (known?.releaseInfo || item.releaseInfo || '').slice(0, 4)
  const facts = [year, known?.runtime, known?.imdbRating ? `★ ${known.imdbRating}` : '', seasons.filter((n) => n > 0).length > 0 ? `${seasons.filter((n) => n > 0).length} temporada${seasons.filter((n) => n > 0).length > 1 ? 's' : ''}` : ''].filter(Boolean)
  const playVideo = detail?.type === 'series' ? (nextVideo ?? firstVideo) : undefined
  // As fontes do que o botao principal vai tocar ja sao buscadas agora.
  const prefetchVideo = resumable ? resumeVideo : playVideo
  useEffect(() => {
    if (!detail || !active) return
    const timer = window.setTimeout(() => prefetchSources(detail, prefetchVideo), 600)
    return () => window.clearTimeout(timer)
  }, [detail, active, prefetchVideo])
  const playLabel = detail?.type === 'series' && playVideo ? `Assistir T${playVideo.season}:E${playVideo.episode}` : 'Assistir'

  return (
    <div className="tv-details" ref={rootRef}>
      <Ambient key={ambientOf(detail ?? item)} src={ambientOf(detail ?? item)} />
      <Backdrop src={art} className="tv-details-art" />
      <div className="tv-details-shade" />
      <div className="tv-details-scroll" data-scroll="260">
        <div className="tv-scroll-inner">
        <div className="tv-details-top" data-scroll-top>
          <TitleArt logo={known?.logo} name={item.name} className="is-details" />
          <div className="tv-facts">
            {rating ? <span className={`tv-age tv-age-${ratingTone(rating)}`}>{rating.rating}</span> : null}
            {facts.map((fact, i) => <span key={i}>{fact}</span>)}
          </div>
          {known?.genres.length ? <div className="tv-genres">{known.genres.slice(0, 4).join(', ')}</div> : null}
          {!detail && !failed ? <div className="tv-details-loading"><Spinner /></div> : null}
          {failed ? <p className="tv-details-text">Não foi possível carregar os detalhes. Aperte Voltar e tente de novo.</p> : null}
          {detail ? (
            <>
              <div className="tv-actions" data-row>
                {resumable ? (
                  <button type="button" className="tv-btn is-primary" data-focus data-autofocus
                    onClick={() => onPlay(detail, resumeVideo, resumable.positionMs, resumable.pick)}>
                    <Icon name="play" size={34} />
                    <span>Continuar{detail.type === 'series' && resumable.season ? ` ${episodeLabel(resumable)}` : ''}<small>{remainingLabel(resumable)}</small></span>
                  </button>
                ) : null}
                <button type="button" className={`tv-btn${resumable ? '' : ' is-primary'}`} data-focus data-autofocus={resumable ? undefined : true}
                  onClick={() => onPlay(detail, playVideo, 0)}>
                  <Icon name="play" size={34} /><span>{resumable ? (detail.type === 'series' ? playLabel : 'Do início') : playLabel}</span>
                </button>
                {detail.trailers.length > 0 ? (
                  <button type="button" className="tv-btn" data-focus onClick={() => onTrailer(detail.trailers[0].ytId)}>
                    <Icon name="trailer" size={34} /><span>Trailer</span>
                  </button>
                ) : null}
                {resumable ? (
                  <button type="button" className="tv-btn tv-btn-round" data-focus aria-label="Tirar de Continuar assistindo" onClick={() => forgetRecent(resumable.key)}>
                    <Icon name="del" size={34} /><span className="tv-btn-tip">Tirar de Continuar</span>
                  </button>
                ) : null}
                <button type="button" className={`tv-btn tv-btn-round${saved ? ' is-on' : ''}`} data-focus aria-label="Minha lista"
                  onClick={() => toggleList({ ...item, background: detail.background || item.background, poster: detail.poster || item.poster })}>
                  <Icon name={saved ? 'check' : 'list'} size={36} /><span className="tv-btn-tip">{saved ? 'Na minha lista' : 'Minha lista'}</span>
                </button>
              </div>
              {detail.description ? <p className="tv-details-text">{detail.description}</p> : null}
              {detail.cast.length ? <p className="tv-details-cast"><b>Elenco:</b> {detail.cast.slice(0, 5).join(', ')}</p> : null}
              {detail.director.length ? <p className="tv-details-cast"><b>Direção:</b> {detail.director.slice(0, 3).join(', ')}</p> : null}
            </>
          ) : null}
        </div>
        {detail?.type === 'series' && seasons.length > 0 ? (
          <>
            <section className="tv-seasons" data-row>
              <div className="tv-row-clip">
                <div className="tv-row-track" data-track="0">
                  {seasons.map((n) => (
                    <button key={n} type="button" data-focus className={`tv-chip${n === season ? ' is-on' : ''}`} onClick={() => pickSeason(n)}>
                      {n === 0 ? 'Especiais' : `Temporada ${n}`}
                    </button>
                  ))}
                </div>
              </div>
            </section>
            <div className="tv-episodes">
              <Row title={`${episodes.length} episódio${episodes.length === 1 ? '' : 's'}`}>
                {episodes.map((video) => {
                  const watching = recent && recent.season === video.season && recent.episode === video.episode
                  const pct = watching && recent.durationMs > 0 ? Math.min(100, (recent.positionMs / recent.durationMs) * 100) : 0
                  return (
                    <button key={video.id} type="button" data-focus className="tv-card tv-episode"
                      onClick={() => onPlay(detail, video, watching && !isFinished(recent) ? recent.positionMs : 0, watching ? recent.pick : undefined)}>
                      <span className="tv-episode-thumb">
                        <Img src={sized(video.thumbnail, 'w500') || sized(detail.background, 'w780')} className="tv-wide-img" />
                        <span className="tv-wide-play"><Icon name="play" size={36} /></span>
                        {pct > 0 ? <span className="tv-wide-bar"><span style={{ width: `${pct}%` }} /></span> : null}
                      </span>
                      <span className="tv-episode-name">{video.episode}. {video.name || `Episódio ${video.episode}`}</span>
                      {video.overview ? <span className="tv-episode-text">{video.overview}</span> : null}
                    </button>
                  )
                })}
              </Row>
            </div>
          </>
        ) : null}
        <div className="tv-rows-end" />
        </div>
      </div>
    </div>
  )
}
