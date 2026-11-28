import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { BasicPicker } from './BasicPicker'
import type { CatalogStream } from './streams'
import type { LiveSwarms } from './swarmHealth'

const s = (label: string, hash: string, languages: string[]): CatalogStream => ({
  quality: '1080p', resolution: '1080p', label, seeders: 50, size: '2 GB', source: '', languages,
  location: { kind: 'torrent', infoHash: hash.repeat(40), fileIdx: 0, fileName: 'f.mkv', trackers: [] },
  pluginId: 'p', pluginName: 'p',
})

const t = Object.assign((key: string) => key, { language: 'pt-BR' }) as never

describe('BasicPicker safety net', () => {
  it('puts the strongest source in the race when the preferred ones are all weak', () => {
    localStorage.setItem('ss.basic-prefs.v1', JSON.stringify({ quality: '1080p', language: 'dubbed' }))
    const streams = [s('dub-a', 'a', ['🇧🇷']), s('dub-b', 'b', ['🇧🇷']), s('dub-c', 'c', ['🇧🇷']), s('dub-d', 'd', ['🇧🇷']), s('orig-strong', 'e', [])]
    const live: LiveSwarms = {
      loading: false, unreachable: false,
      counts: new Map([['a', 2], ['b', 3], ['c', 2], ['d', 2], ['e', 80]].map(([h, n]) => [String(h).repeat(40), { seeders: Number(n), leechers: 0 }])),
    }
    const onWatch = vi.fn()
    render(<BasicPicker streams={streams} live={live} t={t} onWatch={onWatch} />)
    fireEvent.click(screen.getByText('basic.watch'))
    const labels = (onWatch.mock.calls[0][0] as CatalogStream[]).map((x) => x.label)
    expect(labels.slice(0, 3)).toContain('orig-strong')
  })
})
