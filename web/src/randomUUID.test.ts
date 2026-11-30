import { afterEach, describe, expect, it, vi } from 'vitest'

describe('randomUUID fallback', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

  it('fills in for a page opened by the LAN address, where it is missing', async () => {
    const real = globalThis.crypto
    const insecure = { getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => real.getRandomValues(bytes) } as unknown as Crypto
    vi.stubGlobal('crypto', insecure)
    await import('./randomUUID')
    const ids = new Set(Array.from({ length: 50 }, () => insecure.randomUUID()))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('leaves the browser implementation alone', async () => {
    const native = () => 'native'
    const secure = { randomUUID: native } as unknown as Crypto
    vi.stubGlobal('crypto', secure)
    await import('./randomUUID')
    expect(secure.randomUUID).toBe(native)
  })
})
