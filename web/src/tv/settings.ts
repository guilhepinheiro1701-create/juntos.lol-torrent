import type { LanguageChoice, QualityChoice } from '../catalog/autoPick'

export interface TvSettings {
  quality: QualityChoice
  language: LanguageChoice
  /** Legenda em portugues ligada sozinha quando o audio nao e portugues. */
  autoSubs: boolean
}

const KEY = 'ss.tv.settings.v1'
const DEFAULTS: TvSettings = { quality: '1080p', language: 'dubbed', autoSubs: true }

export function readTvSettings(): TvSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TvSettings>
    return {
      quality: (['auto', '2160p', '1080p', '720p', 'sd'] as const).includes(raw.quality as never) ? raw.quality as QualityChoice : DEFAULTS.quality,
      language: (['auto', 'dubbed', 'original'] as const).includes(raw.language as never) ? raw.language as LanguageChoice : DEFAULTS.language,
      autoSubs: typeof raw.autoSubs === 'boolean' ? raw.autoSubs : DEFAULTS.autoSubs,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function writeTvSettings(settings: TvSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {}
}
