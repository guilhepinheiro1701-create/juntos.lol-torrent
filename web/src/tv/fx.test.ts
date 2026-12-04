import { beforeEach, describe, expect, it } from 'vitest'
import { chromiumMajor, tierForFrames } from './fx'
import { refractionProfile } from './liquidGlass'
import { readTvSettings } from './settings'

describe('chromiumMajor', () => {
  it('le a versao do Chrome e a do Tizen (que vem sem "Chrome/")', () => {
    expect(chromiumMajor('Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146/6.0 TV Safari/537.36')).toBe(76)
    expect(chromiumMajor('Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/9.0 Chrome/120.0.6099.5 TV Safari/537.36')).toBe(120)
    expect(chromiumMajor('Mozilla/5.0 (X11; Linux) Firefox/130')).toBeNull()
  })
})

describe('tierForFrames', () => {
  it('60 quadros por segundo aguenta vidro liquido; 40, so fosco; 25, leve', () => {
    expect(tierForFrames(Array(40).fill(16.7))).toBe('glass')
    expect(tierForFrames(Array(40).fill(24))).toBe('frost')
    expect(tierForFrames(Array(40).fill(40))).toBe('lite')
    expect(tierForFrames([])).toBe('lite')
  })
  it('alguns quadros lentos nao derrubam o nivel (vale o p75)', () => {
    expect(tierForFrames([...Array(32).fill(16.7), ...Array(8).fill(60)])).toBe('glass')
  })
})

describe('refractionProfile', () => {
  it('desvia mais na borda que no meio do vidro', () => {
    const profile = refractionProfile(30, 11)
    expect(Math.abs(profile[0])).toBeGreaterThan(Math.abs(profile[profile.length - 1]))
  })
})

describe('efeitos nas configuracoes', () => {
  beforeEach(() => localStorage.clear())
  it('o "full" antigo (so o padrao) vira automatico; o escolhido fica', () => {
    localStorage.setItem('ss.tv.settings.v1', JSON.stringify({ effects: 'full' }))
    expect(readTvSettings().effects).toBe('auto')
    localStorage.setItem('ss.tv.settings.v1', JSON.stringify({ effects: 'full', effectsChosen: true }))
    expect(readTvSettings().effects).toBe('full')
    localStorage.setItem('ss.tv.settings.v1', JSON.stringify({ effects: 'lite' }))
    expect(readTvSettings().effects).toBe('lite')
    localStorage.clear()
    expect(readTvSettings().effects).toBe('auto')
  })
})
