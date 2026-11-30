/** Quanto tempo o "de novo para sair" vale. */
export const EXIT_CONFIRM_MS = 3_000
/** Um toque que o controle manda duas vezes chega dentro deste tempo. */
const SAME_PRESS_MS = 350

export interface BackState {
  /** Ainda preparando, ou falhou: nao ha filme para perder. */
  noVideo: boolean
  menu: boolean
  scrubbing: boolean
  offerNext: boolean
  /** A barra esta na tela. */
  barVisible: boolean
  /** O aviso "de novo para sair" esta na tela. */
  confirming: boolean
}

export type BackAction = 'exit' | 'close-menu' | 'cancel-scrub' | 'dismiss-next' | 'hide-bar' | 'ask'

/**
 * O que Voltar faz no player: fecha o que esta por cima, uma coisa por toque.
 * So sai do filme com a tela limpa e apertando de novo. A barra some sozinha;
 * sem a confirmacao, um toque dado um instante depois disso fechava o filme.
 */
export function backAction(state: BackState): BackAction {
  if (state.menu) return 'close-menu'
  if (state.noVideo) return 'exit'
  if (state.scrubbing) return 'cancel-scrub'
  if (state.offerNext) return 'dismiss-next'
  if (state.barVisible) return 'hide-bar'
  return state.confirming ? 'exit' : 'ask'
}

/** Botao segurado, ou o mesmo toque entregue duas vezes. */
export function isSamePress(event: Pick<KeyboardEvent, 'repeat'>, now: number, last: number): boolean {
  return event.repeat || now - last < SAME_PRESS_MS
}
