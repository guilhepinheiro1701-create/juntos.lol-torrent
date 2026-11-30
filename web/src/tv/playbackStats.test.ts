import { describe, expect, it } from 'vitest'
import { HICCUP_AHEAD_S, PlaybackStats } from './playbackStats'

const video = (dropped = 0) => ({
  videoWidth: 1920, videoHeight: 1080,
  getVideoPlaybackQuality: () => ({ totalVideoFrames: 1000, droppedVideoFrames: dropped }),
}) as unknown as HTMLVideoElement

describe('PlaybackStats', () => {
  it('tells a TV that could not keep up from missing video', () => {
    const stats = new PlaybackStats()
    expect(stats.stalled(HICCUP_AHEAD_S + 10)).toBe(true)
    expect(stats.stalled(0.2)).toBe(false)
    expect(stats.report(video(), 0.2)).toMatchObject({ hiccups: 1, starved: 1, aheadMs: 200, width: 1920, height: 1080 })
  })

  it('measures only real video segments', () => {
    const stats = new PlaybackStats()
    stats.fragment(5_000, 1)
    stats.fragment(1_000_000, 1000)
    stats.fragment(1_000_000, 100)
    stats.fragment(1_000_000, 200)
    expect(stats.report(video(), 5)).toMatchObject({ slowestKbps: 8000, medianKbps: 40000 })
  })

  it('counts frames lost while the bar is showing apart', () => {
    const stats = new PlaybackStats()
    stats.sample(3, false)
    stats.sample(10, true)
    stats.sample(12, false)
    expect(stats.report(video(12), 5)).toMatchObject({ dropped: 12, droppedWithBar: 7 })
  })

  it('never sends anything but a short codec name', () => {
    const stats = new PlaybackStats()
    stats.codecs = `hvc1.2.4.L153.B0,ec-3 "http://x/${'a'.repeat(99)}`
    const { codecs } = stats.report(video(), 0)
    expect(codecs).toMatch(/^hvc1\.2\.4\.L153\.B0,ec-3[A-Za-z0-9.,_-]*$/)
    expect(codecs.length).toBeLessThanOrEqual(60)
  })
})
