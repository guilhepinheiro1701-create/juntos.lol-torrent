import { describe, expect, it } from 'vitest'
import { deadSource } from './TvPlayer'

const swarm = (haveBytes: number, downSpeed: number) => ({ peers: 0, downSpeed, haveBytes, selectedBytes: 1e9 })

describe('deadSource', () => {
  it('gives up on a torrent that sent nothing for 75 s', () => {
    expect(deadSource({ status: 'uploading', preparation: { swarm: swarm(0, 0) } }, 80_000)).toBe(true)
    expect(deadSource({ status: 'uploading' }, 80_000)).toBe(true)
  })

  it('waits while bytes arrive, before the time, and once ready', () => {
    expect(deadSource({ status: 'uploading', preparation: { swarm: swarm(0, 0) } }, 30_000)).toBe(false)
    expect(deadSource({ status: 'uploading', preparation: { swarm: swarm(4_000_000, 0) } }, 80_000)).toBe(false)
    expect(deadSource({ status: 'uploading', preparation: { swarm: swarm(0, 50_000) } }, 80_000)).toBe(false)
    expect(deadSource({ status: 'ready' }, 500_000)).toBe(false)
  })
})
