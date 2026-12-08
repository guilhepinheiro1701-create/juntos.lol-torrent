import { describe, expect, it } from 'vitest'
import { chooseAudio, honestBadges, isFalseDub } from './audioChoice'

const hindi = { name: 'audio_0', lang: 'hin' }
const english = { name: 'audio_1', lang: 'eng' }
const portuguese = { name: 'audio_2', lang: 'por' }

describe('chooseAudio', () => {
  it('starts in Portuguese when the file has it', () => {
    expect(chooseAudio([hindi, english, portuguese], 0, false)).toBe(2)
  })

  it('starts a Hindi + English film in English', () => {
    expect(chooseAudio([hindi, english], 0, false)).toBe(1)
    expect(chooseAudio([hindi, english], -1, true)).toBe(1)
  })

  it('leaves every other original alone', () => {
    expect(chooseAudio([{ lang: 'jpn' }, english], 0, false)).toBe(0)
    expect(chooseAudio([hindi], 0, false)).toBe(0)
    expect(chooseAudio([], -1, false)).toBe(-1)
    expect(chooseAudio([english, portuguese], 0, true)).toBe(0)
  })
})

describe('honestBadges', () => {
  it('drops "dubbed" when no track is Portuguese', () => {
    expect(honestBadges(['4K', 'Dublado · Dual'], [hindi, english])).toEqual(['4K', 'Sem áudio em português'])
  })

  it('keeps it when Portuguese is there, or might be', () => {
    expect(honestBadges(['Dublado'], [english, portuguese])).toEqual(['Dublado'])
    expect(honestBadges(['Dublado'], [english, { lang: 'und' }])).toEqual(['Dublado'])
    expect(honestBadges(['Dublado'], [])).toEqual(['Dublado'])
  })
})

describe('isFalseDub', () => {
  it('catches a dub badge with only foreign tracks', () => {
    expect(isFalseDub(['4K', 'Dublado · Dual'], [{ name: '', lang: 'hin' }, { name: '', lang: 'eng' }])).toBe(true)
  })
  it('trusts the badge when Portuguese is there or a track has no language', () => {
    expect(isFalseDub(['Dublado · Dual'], [{ name: '', lang: 'por' }, { name: '', lang: 'eng' }])).toBe(false)
    expect(isFalseDub(['Dublado · Dual'], [{ name: '', lang: 'und' }, { name: '', lang: 'eng' }])).toBe(false)
    expect(isFalseDub(['Dublado · Dual'], [{ name: '', lang: 'spa' }, { name: '', lang: 'und' }])).toBe(true)
    expect(isFalseDub(['Dublado · Dual'], [{ name: 'Português', lang: 'und' }, { name: '', lang: 'spa' }])).toBe(false)
    expect(isFalseDub(['Áudio original'], [{ name: '', lang: 'eng' }])).toBe(false)
    expect(isFalseDub(['Dublado'], [])).toBe(false)
  })
})
