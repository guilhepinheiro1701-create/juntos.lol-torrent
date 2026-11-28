import { afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { inList, readList, toggleList } from './myList'
import { ListButton } from './catalog/ListButton'
import { parseTrailers } from './catalog/tmdb'
import { Top10Row } from './catalog/Top10Row'

const meta = { type: 'movie' as const, id: 'tt0816692', name: 'Interestelar', poster: 'p.jpg', background: 'b.jpg', releaseInfo: '2014' }

afterEach(() => localStorage.clear())

describe('Minha lista', () => {
  it('adds, keeps the newest first, and removes on a second toggle', () => {
    expect(toggleList(meta)).toBe(true)
    expect(toggleList({ ...meta, id: 'tt1375666', name: 'A Origem' })).toBe(true)
    expect(readList().map((entry) => entry.name)).toEqual(['A Origem', 'Interestelar'])
    expect(inList('movie', 'tt0816692')).toBe(true)
    expect(toggleList(meta)).toBe(false)
    expect(inList('movie', 'tt0816692')).toBe(false)
  })

  it('survives a corrupted store', () => {
    localStorage.setItem('ss.mylist.v1', '{not json')
    expect(readList()).toEqual([])
  })

  it('the button reflects and flips the state', () => {
    render(<ListButton meta={meta} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    act(() => { fireEvent.click(button) })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(inList('movie', 'tt0816692')).toBe(true)
  })
})

describe('parseTrailers', () => {
  it('reads titled trailers first, dubbed ahead, and ignores junk ids', () => {
    const out = parseTrailers({
      trailerStreams: [{ title: 'Trailer (leg)', ytId: 'BYUZhddDbdc' }, { title: 'Trailer dublado', ytId: 'mbbPSq63yuM' }, { ytId: '<script>' }],
      trailers: [{ source: 'mbbPSq63yuM' }, { source: 'i6avfCqKcQo' }],
    })
    expect(out.map((trailer) => trailer.ytId)).toEqual(['mbbPSq63yuM', 'BYUZhddDbdc', 'i6avfCqKcQo'])
  })
})

describe('Top10Row', () => {
  it('ranks the first ten with a poster', () => {
    const metas = Array.from({ length: 14 }, (_, i) => ({ ...meta, id: `tt${i}`, name: `Filme ${i}`, poster: i === 2 ? '' : 'p.jpg' }))
    render(<Top10Row title="Top 10" metas={metas} onOpen={() => undefined} />)
    const cards = screen.getAllByRole('button').filter((b) => /^\d+\./.test(b.getAttribute('aria-label') ?? ''))
    expect(cards).toHaveLength(10)
    expect(cards[2].getAttribute('aria-label')).toBe('3. Filme 3')
  })
})
