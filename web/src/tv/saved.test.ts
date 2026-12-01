import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogMeta, MetaDetail } from '../catalog/tmdb'
import { readBrief, readRow, rememberBrief, writeRow } from './saved'

const film = (id: string, extra: Partial<CatalogMeta> = {}): CatalogMeta => ({ id, type: 'movie', name: id, poster: '', releaseInfo: '2026', ...extra })

describe('saved catalog', () => {
  beforeEach(() => { localStorage.clear(); vi.restoreAllMocks() })

  it('gives back a row, with its age and its texts cut short', () => {
    writeRow('movie', 'Action', [film('a', { description: 'x'.repeat(5000) })], 123)
    const row = readRow('movie', 'Action')!
    expect(row.at).toBe(123)
    expect(row.metas[0].description).toHaveLength(320)
    expect(readRow('movie')).toBeNull()
    expect(readRow('series', 'Action')).toBeNull()
  })

  it('never replaces a good row with an empty one', () => {
    writeRow('movie', undefined, [film('a')])
    writeRow('movie', undefined, [])
    expect(readRow('movie')?.metas).toHaveLength(1)
  })

  it('ignores what it cannot read', () => {
    for (const bad of ['{', 'null', '{"at":1}', '{"at":1,"metas":[null,{"id":1}]}', '{"at":"x","metas":[]}']) {
      localStorage.setItem('ss.tv.row.v1.movie|', bad)
      expect(readRow('movie')).toBeNull()
    }
  })

  it('gives up its own copies, and nothing else, when space runs out', () => {
    localStorage.setItem('ss.recents.v1', 'history')
    writeRow('movie', undefined, [film('a')])
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    writeRow('movie', 'Action', [film('b')])
    set.mockRestore()
    expect(readRow('movie')).toBeNull()
    expect(localStorage.getItem('ss.recents.v1')).toBe('history')
  })

  it('remembers the summary of a title, without its episodes', () => {
    vi.useFakeTimers()
    const detail = { ...film('t'), imdbId: null, background: 'b', logo: 'l', description: 'd', runtime: '2h', imdbRating: '8', genres: ['Drama'], cast: [], director: [], videos: [{ id: 'v', season: 1, episode: 1, name: 'x' }], trailers: [] } as MetaDetail
    rememberBrief('movie', 't', detail)
    expect(readBrief('movie', 't')).toMatchObject({ logo: 'l', genres: ['Drama'] })
    expect(localStorage.getItem('ss.tv.briefs.v1')).toBeNull()
    vi.advanceTimersByTime(3_000)
    expect(localStorage.getItem('ss.tv.briefs.v1')).not.toContain('episode')
    vi.useRealTimers()
  })
})
