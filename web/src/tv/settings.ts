import type { LanguageChoice, QualityChoice } from '../catalog/autoPick'
import { startFx, type FxChoice } from './fx'

export interface TvSettings {
  quality: QualityChoice
  language: LanguageChoice
  /** Legenda em portugues ligada sozinha quando o audio nao e portugues. */
  autoSubs: boolean
  /**
   * "auto": a TV e medida e escolhe (fx.ts); "full": vidro liquido sempre;
   * "lite": vidro pre-renderizado e brilhos fixos (TVs mais lentas);
   * "legacy": o visual de antes, sem animacoes (TVs que travam no leve).
   */
  effects: FxChoice
  /** A pessoa escolheu os efeitos (antes, "full" era so o padrao). */
  effectsChosen?: boolean
}

const KEY = 'ss.tv.settings.v1'
const DEFAULTS: TvSettings = { quality: '1080p', language: 'dubbed', autoSubs: true, effects: 'auto' }

export function readTvSettings(): TvSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TvSettings>
    return {
      quality: (['auto', '2160p', '1080p', '720p', 'sd'] as const).includes(raw.quality as never) ? raw.quality as QualityChoice : DEFAULTS.quality,
      language: (['auto', 'dubbed', 'original'] as const).includes(raw.language as never) ? raw.language as LanguageChoice : DEFAULTS.language,
      autoSubs: typeof raw.autoSubs === 'boolean' ? raw.autoSubs : DEFAULTS.autoSubs,
      // "full" guardado sem escolha explicita era so o padrao antigo: vira automatico.
      effects: raw.effects === 'lite' || raw.effects === 'legacy' ? raw.effects : raw.effects === 'full' && raw.effectsChosen ? 'full' : 'auto',
      effectsChosen: raw.effectsChosen === true,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function writeTvSettings(settings: TvSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {}
  applyEffects(settings.effects)
}

/** Decide o nivel de efeitos (classe fx-* no <html>, lida pelo CSS). */
export function applyEffects(effects: TvSettings['effects']): void {
  startFx(effects)
}
