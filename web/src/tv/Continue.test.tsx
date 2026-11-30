import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecentEntry } from '../recents'
import { ContinueScreen } from './Continue'
import { coverCrop } from './media'
import { splitRecents } from './recentList'

const MIN = 60_000
const entry = (name: string, positionMs: number, durationMs: number, extra: Partial<RecentEntry> = {}): RecentEntry => ({
  key: `movie:${name}`, type: 'movie', catalogId: name, name, poster: '', background: '',
  pick: { stream: { location: {} }, target: { type: 'movie', id: name } } as unknown as RecentEntry['pick'],
  positionMs, durationMs, updatedAt: 1, ...extra,
})

describe('ContinueScreen', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)
  const save = (...entries: RecentEntry[]) => localStorage.setItem('ss.recents.v1', JSON.stringify(entries))

  it('shows where each title stopped and resumes exactly that entry', () => {
    const series = entry('Dark', 23 * MIN + 10_000, 50 * MIN, { key: 'series:Dark', type: 'series', season: 1, episode: 2, updatedAt: 9 })
    save(entry('Sintel', 5 * MIN, 15 * MIN), series)
    const onResume = vi.fn()
    render(<ContinueScreen active onResume={onResume} />)
    const cards = screen.getAllByRole('button')
    expect(cards.map((card) => card.textContent)).toEqual([
      'DarkT1:E2 · parou em 23:10 · restam 27 min',
      'Sintelparou em 5:00 · restam 10 min',
    ])
    fireEvent.click(cards[0])
    expect(onResume).toHaveBeenCalledWith(expect.objectContaining({ key: 'series:Dark', season: 1, episode: 2, positionMs: series.positionMs }))
  })

  it('keeps finished titles apart, to watch again', () => {
    save(entry('Visto', 99 * MIN, 100 * MIN), entry('Meio', 40 * MIN, 100 * MIN), entry('SoAbriu', 5_000, 100 * MIN))
    render(<ContinueScreen active onResume={() => {}} />)
    expect(screen.getByText('Já assistidos')).toBeTruthy()
    expect(screen.getAllByRole('button').map((card) => card.textContent)).toEqual([
      'Meioparou em 40:00 · restam 1h00', 'VistoAssistir de novo',
    ])
  })

  it('explains the empty screen', () => {
    render(<ContinueScreen active onResume={() => {}} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByText(/Nada por aqui ainda/)).toBeTruthy()
  })

  it('says only where it stopped when the length is unknown', () => {
    save(entry('SemDuracao', 12 * MIN, 0))
    render(<ContinueScreen active onResume={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('SemDuracaoparou em 12:00')
  })
})

it('splitRecents keeps the newest-first order in each group', () => {
  const list = [entry('a', 2 * MIN, 90 * MIN), entry('b', 89 * MIN, 90 * MIN), entry('c', 3 * MIN, 90 * MIN)]
  const { watching, finished } = splitRecents(list)
  expect([watching.map((e) => e.name), finished.map((e) => e.name)]).toEqual([['a', 'c'], ['b']])
})

it('coverCrop crops like object-fit: cover', () => {
  expect(coverCrop(320, 90, 16 / 9)).toEqual({ x: 80, y: 0, w: 160, h: 90 })
  expect(coverCrop(160, 240, 16 / 9)).toEqual({ x: 0, y: 75, w: 160, h: 90 })
})
