import { describe, expect, it } from 'vitest'
import Hls from 'hls.js'
import { insist, NETWORK_LIMIT_MS, patient, Recovery } from './recovery'

describe('insist', () => {
  const ask = (count: number, isTimeout: boolean, code: number | undefined, retry = false) =>
    insist(null, count, isTimeout, code === undefined ? undefined : { url: '', code }, retry)

  it('asks again for the same file while the server cannot be reached', () => {
    expect(ask(100, false, 0)).toBe(true)
    expect(ask(100, false, 502)).toBe(true)
    expect(ask(100, true, undefined)).toBe(true)
    expect(ask(225, false, 0)).toBe(false)
  })

  it('leaves every other error to hls.js', () => {
    for (const retry of [true, false]) {
      expect(ask(0, false, 404, retry)).toBe(retry)
      expect(ask(0, false, undefined, retry)).toBe(retry)
    }
  })

  it('keeps the limits hls.js already has', () => {
    const own = Hls.DefaultConfig.fragLoadPolicy
    const policy = patient(own).default
    expect(policy).toMatchObject({ maxLoadTimeMs: own.default.maxLoadTimeMs, maxTimeToFirstByteMs: own.default.maxTimeToFirstByteMs })
    expect(policy.errorRetry).toMatchObject({ maxNumRetry: own.default.errorRetry!.maxNumRetry, shouldRetry: insist })
    expect(policy.timeoutRetry?.shouldRetry).toBe(insist)
  })
})

describe('Recovery', () => {
  it('keeps trying through a long outage, waiting at most 8 s', () => {
    const recovery = new Recovery()
    expect([0, 1, 2, 3, 4, 5].map((i) => recovery.network(i * 8_000))).toEqual([1_000, 2_000, 4_000, 8_000, 8_000, 8_000])
    expect(recovery.network(NETWORK_LIMIT_MS)).toBe(8_000)
    expect(recovery.network(NETWORK_LIMIT_MS + 1)).toBeNull()
  })

  it('counts each outage on its own', () => {
    const recovery = new Recovery()
    for (let i = 0; i < 50; i += 1) {
      expect(recovery.network(i * NETWORK_LIMIT_MS)).toBe(1_000)
      recovery.progress()
    }
  })

  it('stops on a video that keeps failing, but not on old failures', () => {
    const recovery = new Recovery()
    expect([0, 1, 2, 3, 4, 5].map((i) => recovery.video(i * 1_000))).toEqual([1, 2, 3, 4, 5, 6])
    recovery.progress()
    expect(recovery.video(6_000)).toBe(0)
    expect(recovery.video(70_000)).toBe(1)
  })
})
