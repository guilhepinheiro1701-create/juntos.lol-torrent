import { describe, expect, it } from 'vitest'
import { formatWait, leadNeeded, leadOf, lighter, ProductionPace, shouldSwitch, waitMs } from './slowSource'

const region = (producedMs: number, growing = true, n = 1) => ({ n, startMs: 0, producedMs, growing })

describe('ProductionPace', () => {
  it('measures media produced per second of clock', () => {
    const pace = new ProductionPace()
    pace.note(0, region(0))
    expect(pace.rate()).toBeNull()
    pace.note(30_000, region(24_000))
    expect(pace.rate()).toBeCloseTo(0.8)
  })

  it('forgets the measure when the region changes or is complete', () => {
    const pace = new ProductionPace()
    pace.note(0, region(0))
    pace.note(30_000, region(30_000))
    pace.note(31_000, region(0, true, 2))
    expect(pace.rate()).toBeNull()
    pace.note(60_000, region(30_000, false, 2))
    expect(pace.rate()).toBeNull()
  })

  it('keeps only about the last minute', () => {
    const pace = new ProductionPace()
    pace.note(0, region(0))
    pace.note(60_000, region(60_000))
    pace.note(120_000, region(90_000))
    pace.note(180_000, region(120_000))
    expect(pace.rate()).toBeCloseTo(0.5)
  })
})

describe('waiting for a slow source', () => {
  it('needs no lead when the source keeps up', () => {
    expect(leadNeeded(1.2, 3_600_000)).toBe(0)
    expect(leadNeeded(null, 3_600_000)).toBe(0)
  })

  it('needs enough lead for the next ten minutes', () => {
    expect(leadNeeded(0.9, 3_600_000)).toBeCloseTo(60_000)
    expect(leadNeeded(0.9, 100_000)).toBeCloseTo(10_000)
  })

  it('estimates the wait and switches when it is too long', () => {
    expect(waitMs(0.9, 0, 60_000)).toBeCloseTo(66_667, -2)
    expect(shouldSwitch(0.9, 3_600_000, 0)).toBe(false)
    expect(shouldSwitch(0.6, 3_600_000, 0)).toBe(true)
    expect(shouldSwitch(null, 3_600_000, 0)).toBe(false)
  })

  it('counts a finished region as fully ahead', () => {
    expect(leadOf({ n: 1, startMs: 0, producedMs: 50_000, growing: false }, 10_000)).toBe(Infinity)
    expect(leadOf({ n: 1, startMs: 60_000, producedMs: 50_000, growing: true }, 100_000)).toBe(10_000)
  })

  it('steps down one quality', () => {
    expect(lighter('2160p')).toBe('1080p')
    expect(lighter('1080p')).toBe('720p')
    expect(lighter('720p')).toBeNull()
  })

  it('says the wait in plain words', () => {
    expect(formatWait(12_000)).toBe('cerca de 10 s')
    expect(formatWait(80_000)).toBe('cerca de 1 min 20 s')
    expect(formatWait(Infinity)).toBe('calculando…')
  })
})
