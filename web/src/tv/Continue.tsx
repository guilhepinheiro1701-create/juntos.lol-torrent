import { useEffect, useRef } from 'react'
import { episodeLabel, formatClock, isFinished, type RecentEntry } from '../recents'
import { focusFirst } from './focus'
import { sized } from './art'
import { cardData, entryMeta, remainingLabel } from './media'
import { splitRecents, useRecents } from './recentList'
import { Icon, Img } from './ui'

const PER_LINE = 4

/** `full` mostra tambem o ponto exato em que parou. */
export function ContinueCard({ entry, full, onSelect, onFocusMeta }: { entry: RecentEntry; full?: boolean; onSelect: () => void; onFocusMeta?: () => void }) {
  const done = isFinished(entry)
  const pct = done ? 100 : entry.durationMs > 0 ? Math.min(100, (entry.positionMs / entry.durationMs) * 100) : 0
  const remaining = remainingLabel(entry)
  const where = done ? ['Assistir de novo']
    : full && entry.durationMs > entry.positionMs ? [`parou em ${formatClock(entry.positionMs)}`, remaining]
      : full ? [`parou em ${remaining}`] : [remaining]
  return (
    <button type="button" className="tv-card tv-wide" data-focus {...cardData(entryMeta(entry))} onClick={onSelect} onFocus={onFocusMeta}>
      <Img src={sized(entry.background, 'w780') || sized(entry.poster, 'w342')} className="tv-wide-img" />
      <span className="tv-wide-shade" />
      <span className="tv-wide-play"><Icon name={done ? 'restart' : 'play'} size={40} /></span>
      <span className="tv-wide-name">{entry.name}<small>{[episodeLabel(entry), ...where].filter(Boolean).join(' · ')}</small></span>
      <span className="tv-wide-bar"><span style={{ width: `${pct}%` }} /></span>
    </button>
  )
}

function Cards({ entries, onResume }: { entries: RecentEntry[]; onResume: (entry: RecentEntry) => void }) {
  const lines: RecentEntry[][] = []
  for (let i = 0; i < entries.length; i += PER_LINE) lines.push(entries.slice(i, i + PER_LINE))
  return (
    <div className="tv-grid">
      {lines.map((line, i) => (
        <div key={i} className="tv-grid-line" data-row>
          {line.map((entry) => <ContinueCard key={entry.key} entry={entry} full onSelect={() => onResume(entry)} />)}
        </div>
      ))}
    </div>
  )
}

/** A tela do menu lateral: tudo o que ja foi assistido nesta TV. */
export function ContinueScreen({ active, onResume }: { active: boolean; onResume: (entry: RecentEntry) => void }) {
  const entries = useRecents(active)
  const { watching, finished } = splitRecents(entries)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active && rootRef.current && !rootRef.current.contains(document.activeElement)) focusFirst(rootRef.current)
  }, [active, entries.length])
  return (
    <div className="tv-page tv-continue" ref={rootRef}>
      <div className="tv-page-scroll" data-scroll="110">
        <div className="tv-scroll-inner">
          <h1 className="tv-page-title">Continuar assistindo</h1>
          {watching.length === 0 && finished.length === 0
            ? <p className="tv-empty">Nada por aqui ainda. O que você assistir nesta TV aparece aqui, para voltar de onde parou.</p>
            : null}
          {watching.length > 0 ? <Cards entries={watching} onResume={onResume} /> : null}
          {finished.length > 0 ? <h2 className="tv-continue-title">Já assistidos</h2> : null}
          {finished.length > 0 ? <Cards entries={finished} onResume={onResume} /> : null}
          <div className="tv-continue-end" />
        </div>
      </div>
    </div>
  )
}
