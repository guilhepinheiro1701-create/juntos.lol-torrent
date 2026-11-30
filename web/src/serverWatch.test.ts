import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_MS, POLL_MS, RETRY_MS, entryOf, watchServer } from './serverWatch'

const page = (hash: string) => `<!doctype html><head><script type="module" crossorigin src="/tv/assets/tv-${hash}.js"></script></head>`
const OLD = '/tv/assets/tv-old.js'

describe('watchServer', () => {
  let server: () => Promise<Response>
  let stop: () => void = () => {}
  const reload = vi.fn()
  const onOnline = vi.fn()
  let canReload = true

  const start = () => { stop = watchServer({ page: '/tv/', canReload: () => canReload, onOnline, current: OLD, reload }) }
  const serve = (hash: string) => { server = () => Promise.resolve(new Response(page(hash))) }
  const down = () => { server = () => Promise.reject(new TypeError('offline')) }

  beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    reload.mockClear()
    onOnline.mockClear()
    canReload = true
    serve('old')
    vi.stubGlobal('fetch', vi.fn(() => server()))
  })
  afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('finds the built entry and ignores a development page', () => {
    expect(entryOf(page('abc'))).toBe('/tv/assets/tv-abc.js')
    expect(entryOf('<script type="module" src="/src/tv/main.tsx"></script>')).toBe('')
  })

  it('reloads for a new version, and only once for that version', async () => {
    start()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(reload).not.toHaveBeenCalled()
    serve('new')
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(reload).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(reload).toHaveBeenCalledTimes(1)
    serve('newer')
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('waits while a film is open or someone is using the app', async () => {
    serve('new')
    canReload = false
    start()
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(reload).not.toHaveBeenCalled()

    canReload = true
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1_000)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(POLL_MS + 1_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reports the server going to sleep and coming back, not a single blip', async () => {
    start()
    down()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onOnline).not.toHaveBeenCalled()
    serve('old')
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(onOnline).not.toHaveBeenCalled()

    down()
    await vi.advanceTimersByTimeAsync(POLL_MS + RETRY_MS * 4)
    expect(onOnline.mock.calls).toEqual([[false]])
    serve('old')
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(onOnline.mock.calls).toEqual([[false], [true]])
    expect(reload).not.toHaveBeenCalled()
  })

  it('treats an error page as offline and never reloads for one', async () => {
    server = () => Promise.resolve(new Response('bad gateway', { status: 502 }))
    start()
    await vi.advanceTimersByTimeAsync(POLL_MS + RETRY_MS)
    expect(onOnline.mock.calls).toEqual([[false]])
    server = () => Promise.resolve(new Response('<html>outra coisa</html>'))
    await vi.advanceTimersByTimeAsync(RETRY_MS + POLL_MS * 2)
    expect(reload).not.toHaveBeenCalled()
  })

  it('checks at once when the app comes back to the screen', async () => {
    start()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
