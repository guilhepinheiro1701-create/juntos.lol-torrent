import type { LoadPolicy, RetryConfig } from 'hls.js'

/**
 * Quanto o player insiste depois de um erro.
 *
 * Rede: continua tentando enquanto a queda durar (roteador reiniciando, cabo
 * solto, servidor atualizando), sem refazer o player, que jogaria fora o video
 * ja guardado. Video: poucas vezes por minuto, porque um trecho ruim falha
 * sempre igual. Qualquer trecho novo que chega zera a conta da rede.
 */
export const NETWORK_LIMIT_MS = 15 * 60_000
const MEDIA_WINDOW_MS = 60_000
const MEDIA_TRIES = 6
const MAX_WAIT_MS = 8_000
/** Ate aqui, basta o navegador se recuperar; depois, o player e refeito. */
export const MEDIA_SOFT_TRIES = 3

/** Uns 15 minutos, a 4 s por tentativa. */
const SAME_REQUEST_TRIES = 225
const SAME_REQUEST_WAIT_MS = 4_000

/**
 * O hls.js nao repete um pedido sem resposta (codigo 0) enquanto o navegador
 * se diz conectado, e a TV continua "conectada" quando so o servidor cai. Ele
 * entao pula para o trecho seguinte, e o seguinte: em segundos marca como
 * perdido o resto do filme, e nada mais toca quando o servidor volta. Aqui o
 * servidor e um so, na mesma rede: insistir no mesmo pedido e o certo.
 */
export const insist: NonNullable<RetryConfig['shouldRetry']> = (_config, count, isTimeout, response, retry) => {
  // Sem resposta nenhuma (undefined) nao foi a rede: foi ler o trecho.
  const code = response?.code
  const unreachable = isTimeout || code === 0 || (code !== undefined && code >= 500)
  return unreachable ? count < SAME_REQUEST_TRIES : retry
}

/** A mesma politica do hls.js, que espera o servidor voltar. */
export function patient(policy: LoadPolicy): LoadPolicy {
  const retry = (own: RetryConfig | null): RetryConfig => ({
    maxNumRetry: own?.maxNumRetry ?? 0, retryDelayMs: 1_000, maxRetryDelayMs: SAME_REQUEST_WAIT_MS, shouldRetry: insist,
  })
  return { default: { ...policy.default, errorRetry: retry(policy.default.errorRetry), timeoutRetry: retry(policy.default.timeoutRetry) } }
}

export class Recovery {
  private since = 0
  private tries = 0
  private media: number[] = []

  /** Quanto esperar antes de tentar de novo; nada se a queda passou do limite. */
  network(now: number): number | null {
    if (this.tries === 0) this.since = now
    if (now - this.since > NETWORK_LIMIT_MS) return null
    this.tries += 1
    return Math.min(MAX_WAIT_MS, 1_000 * 2 ** (this.tries - 1))
  }

  /** Quantos erros do video no ultimo minuto, com este; 0 se passou do limite. */
  video(now: number): number {
    this.media = this.media.filter((at) => now - at < MEDIA_WINDOW_MS)
    if (this.media.length >= MEDIA_TRIES) return 0
    this.media.push(now)
    return this.media.length
  }

  progress(): void {
    this.tries = 0
  }
}
