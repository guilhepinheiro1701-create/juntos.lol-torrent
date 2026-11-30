import { describe, expect, it } from 'vitest'
import { backAction, isSamePress, type BackState } from './playerBack'

const clear: BackState = { noVideo: false, menu: false, scrubbing: false, offerNext: false, barVisible: false, confirming: false }

describe('Back in the player', () => {
  it('hides the bar instead of closing the film', () => {
    expect(backAction({ ...clear, barVisible: true })).toBe('hide-bar')
    // Even if the confirmation is still on screen.
    expect(backAction({ ...clear, barVisible: true, confirming: true })).toBe('hide-bar')
  })

  it('asks before leaving, then leaves', () => {
    expect(backAction(clear)).toBe('ask')
    expect(backAction({ ...clear, confirming: true })).toBe('exit')
  })

  it('closes one thing at a time, from the top', () => {
    const all = { ...clear, menu: true, scrubbing: true, offerNext: true, barVisible: true }
    expect(backAction(all)).toBe('close-menu')
    expect(backAction({ ...all, menu: false })).toBe('cancel-scrub')
    expect(backAction({ ...all, menu: false, scrubbing: false })).toBe('dismiss-next')
    expect(backAction({ ...all, menu: false, scrubbing: false, offerNext: false })).toBe('hide-bar')
  })

  it('leaves at once while preparing or after a failure', () => {
    expect(backAction({ ...clear, noVideo: true, barVisible: true })).toBe('exit')
  })

  it('counts a held or doubled press as one', () => {
    expect(isSamePress({ repeat: true }, 10_000, 0)).toBe(true)
    expect(isSamePress({ repeat: false }, 1_100, 1_000)).toBe(true)
    expect(isSamePress({ repeat: false }, 1_600, 1_000)).toBe(false)
  })
})
