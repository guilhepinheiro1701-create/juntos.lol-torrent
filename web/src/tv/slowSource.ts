import type { MediaRegion } from '../types'

/**
 * Quando a fonte chega mais devagar do que o filme toca.
 *
 * O servidor prepara o filme a partir do torrent. Se ele produz, digamos, 40 s
 * de filme a cada minuto, nenhum buffer da TV resolve: tocar 12 s e parar de
 * novo vira a regra. Os servicos grandes fazem duas coisas nesse caso: descem
 * para uma versao mais leve (aqui, outra fonte) ou esperam uma vez so o
 * bastante para nao parar mais. As contas das duas ficam aqui.
 */

/** A medida usa o ultimo minuto de preparo; com menos de 20 s ainda nao vale. */
const WINDOW_MS = 60_000
const MIN_SPAN_MS = 20_000
/** Quanto do filme a espera tenta garantir sem nova parada. */
const HORIZON_MS = 10 * 60_000
/** Esperar mais que isto e pior que trocar por uma versao mais leve. */
export const SWITCH_AFTER_MS = 90_000
/** A espera nunca passa disto; depois toca com o que tiver. */
export const MAX_LEAD_WAIT_MS = 120_000

interface Sample { at: number; produced: number }

/** O ritmo do preparo: quantos ms de filme ficam prontos por ms de relogio. */
export class ProductionPace {
  private region = -1
  private samples: Sample[] = []

  note(at: number, region: MediaRegion | null): void {
    // Uma regiao pronta (ou nenhuma) nao diz nada sobre a fonte.
    if (!region || !region.growing) { this.samples = []; this.region = -1; return }
    if (region.n !== this.region) { this.samples = []; this.region = region.n }
    this.samples.push({ at, produced: region.producedMs })
    while (this.samples.length > 2 && at - this.samples[1].at >= WINDOW_MS) this.samples.shift()
  }

  /** null enquanto nao ha medida suficiente. */
  rate(): number | null {
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    if (!first || !last || last.at - first.at < MIN_SPAN_MS) return null
    return Math.max(0, (last.produced - first.produced) / (last.at - first.at))
  }
}

/**
 * Quanto o servidor precisa estar a frente de onde o filme esta para tocar
 * o resto (ate HORIZON_MS) sem parar, no ritmo medido.
 */
export function leadNeeded(rate: number | null, remainingMs: number): number {
  if (rate === null || rate >= 1) return 0
  return Math.min(Math.max(0, remainingMs), HORIZON_MS) * (1 - rate)
}

/** Ja preparado a frente de onde o filme esta, em ms (Infinity se acabou). */
export function leadOf(region: MediaRegion | null, positionMs: number): number {
  if (!region) return Infinity
  if (!region.growing) return Infinity
  return region.startMs + region.producedMs - positionMs
}

/** A resolucao abaixo, para trocar por uma versao mais leve. */
export function lighter(resolution: string): '1080p' | '720p' | null {
  if (resolution === '2160p') return '1080p'
  if (resolution === '1080p') return '720p'
  return null
}

/** Quanto falta esperar, em ms, no ritmo medido (Infinity se nada chega). */
export function waitMs(rate: number | null, lead: number, need: number): number {
  if (lead >= need) return 0
  if (rate === null || rate <= 0) return Infinity
  return (need - lead) / rate
}

/** A espera ficaria longa demais: melhor uma versao mais leve. */
export function shouldSwitch(rate: number | null, remainingMs: number, lead: number): boolean {
  if (rate === null) return false
  return waitMs(rate, Math.max(0, lead), leadNeeded(rate, remainingMs)) > SWITCH_AFTER_MS
}

/** "cerca de 1 min 20 s", para quem esta no sofa. */
export function formatWait(ms: number): string {
  if (!Number.isFinite(ms)) return 'calculando…'
  const s = Math.max(5, Math.round(ms / 5000) * 5)
  if (s < 60) return `cerca de ${s} s`
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `cerca de ${m} min ${r} s` : `cerca de ${m} min`
}
