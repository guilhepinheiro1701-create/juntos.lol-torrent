import { beforeEach, describe, expect, it, vi } from 'vitest'

const hashA = 'a'.repeat(40)
const hashB = 'b'.repeat(40)

vi.mock('../plugins/builtin-source.js', () => ({
  manifest: { id: 'builtin' },
  streams: async () => [
    { title: 'Serie S01E01 1080p\n👤 50 💾 1 GB ⚙️ x', infoHash: hashA },
    { title: 'Serie S01E01 720p\n👤 40 💾 1 GB ⚙️ x', infoHash: hashB },
  ],
}))
vi.mock('../plugins/spawn', () => ({ pageFetch: vi.fn() }))
vi.mock('../catalog/swarmHealth', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchSwarmHealth: async () => undefined }))
vi.mock('../recents', () => ({ rememberStart: vi.fn() }))
vi.mock('../remoteTorrent', () => ({ leaveRoom: vi.fn() }))
vi.mock('../upload', () => ({ createRoomAndUploadTorrent: async () => ({ roomID: 'ROOM' }) }))
const raceOpen = vi.fn()
vi.mock('../pages/raceOpen', () => ({
  RACE_LISTING_MS: 1000,
  RACE_SIZE: 3,
  raceOpen: (...args: unknown[]) => raceOpen(...args),
}))

const { rememberFalseDub, startTitle } = await import('./start')

describe('startTitle', () => {
  beforeEach(() => {
    localStorage.clear()
    raceOpen.mockReset()
    raceOpen.mockImplementation(async (batch: Array<{ stream: { location: { infoHash: string } } }>) => ({
      opened: { session: { destroy() {} } },
      pick: batch[0],
    }))
  })

  it('leaves out the sources that already failed', async () => {
    const detail = { id: 'tt1', imdbId: 'tt1', type: 'series', name: 'Serie', videos: [] } as never
    const video = { season: 1, episode: 1 } as never
    const first = await startTitle(detail, video, new AbortController().signal, () => undefined)
    const second = await startTitle(detail, video, new AbortController().signal, () => undefined, 0, undefined, [first.infoHash])
    expect(first.infoHash).not.toBe('')
    expect(second.infoHash).not.toBe(first.infoHash)
    const raced = raceOpen.mock.calls.at(-1)?.[0] as Array<{ stream: { location: { infoHash: string } } }>
    expect(raced.map((pick) => pick.stream.location.infoHash)).not.toContain(first.infoHash)
  })
  it('skips a remembered false dub only for people who want dubbed', async () => {
    const detail = { id: 'tt1', imdbId: 'tt1', type: 'series', name: 'Serie', videos: [] } as never
    const video = { season: 1, episode: 1 } as never
    const first = await startTitle(detail, video, new AbortController().signal, () => undefined)
    rememberFalseDub(first.infoHash)
    const again = await startTitle(detail, video, new AbortController().signal, () => undefined)
    expect(again.infoHash).not.toBe(first.infoHash)
    localStorage.setItem('ss.tv.settings.v1', JSON.stringify({ language: 'original' }))
    const original = await startTitle(detail, video, new AbortController().signal, () => undefined)
    expect(original.infoHash).toBe(first.infoHash)
  })
})
