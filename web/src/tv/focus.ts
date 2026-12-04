/**
 * Navegacao por controle remoto.
 *
 * Feita para ser barata na TV: cada tecla le a geometria de poucas coisas (a
 * fileira atual e a vizinha), nunca de todos os cartoes da tela, e a rolagem
 * e sempre um `transform` (que a GPU anima), nunca `scrollTop`.
 *
 * - Focavel e o que tem `data-focus`, dentro da camada `data-layer-top`.
 * - Fileiras (`data-row`): esquerda/direita andam pela ordem; cima/baixo vao
 *   para a fileira vizinha, no item lembrado (como nas plataformas de
 *   streaming) ou no mais perto na horizontal.
 * - `data-track` (a faixa da fileira) desliza para o item ficar a esquerda.
 * - `data-scroll` (a pagina) desliza o primeiro filho para a fileira ficar a
 *   `data-scroll` px do topo (ou `data-scroll-at` da fileira); `data-scroll-top`
 *   dentro dela fixa no topo.
 * - O menu lateral (`data-nav`) so se entra pela esquerda.
 */
export type Direction = 'up' | 'down' | 'left' | 'right'

const lastInRow = new WeakMap<Element, HTMLElement>()
let lastContent: HTMLElement | null = null

function shown(element: HTMLElement): boolean {
  // offsetParent e nulo quando algum ancestral esta com display:none.
  return element.offsetParent !== null && !(element as HTMLButtonElement).disabled
}

function layer(): ParentNode {
  return document.querySelector('[data-layer-top]') ?? document
}

export function focusables(root: ParentNode = layer()): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-focus]')).filter(shown)
}

function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

/** O candidato na direcao, pontuado: distancia na direcao + 3x o desvio de lado. */
export function pickNext(from: DOMRect, candidates: Array<{ el: HTMLElement; rect: DOMRect }>, direction: Direction): HTMLElement | null {
  const a = center(from)
  let best: HTMLElement | null = null
  let bestScore = Infinity
  for (const { el, rect } of candidates) {
    const b = center(rect)
    let primary: number
    let ortho: number
    if (direction === 'right') { primary = rect.left - from.right; ortho = Math.abs(b.y - a.y); if (b.x <= a.x + 1) continue }
    else if (direction === 'left') { primary = from.left - rect.right; ortho = Math.abs(b.y - a.y); if (b.x >= a.x - 1) continue }
    else if (direction === 'down') { primary = rect.top - from.bottom; ortho = Math.abs(b.x - a.x); if (b.y <= a.y + 1) continue }
    else { primary = from.top - rect.bottom; ortho = Math.abs(b.x - a.x); if (b.y >= a.y - 1) continue }
    const score = Math.max(primary, 0) + ortho * 3 + (primary < 0 ? 400 : 0)
    if (score < bestScore) { bestScore = score; best = el }
  }
  return best
}

/** Distancia de `element` ate `ancestor`, somando offsetTop (sem forcar layout de mais nada). */
function offsetWithin(element: HTMLElement, ancestor: HTMLElement): number {
  let top = 0
  let node: HTMLElement | null = element
  while (node && node !== ancestor) {
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return top
}

function bringIntoView(element: HTMLElement) {
  const track = element.closest<HTMLElement>('[data-track]')
  if (track) {
    const item = (element.parentElement === track ? element : element.closest<HTMLElement>('[data-track] > *')) ?? element
    const first = track.firstElementChild as HTMLElement | null
    const target = Math.max(0, item.offsetLeft - (first ? first.offsetLeft : 0) - (Number(track.dataset.track) || 0))
    track.style.transform = `translate3d(${-target}px,0,0)`
  }
  const page = element.closest<HTMLElement>('[data-scroll]')
  const inner = page?.firstElementChild as HTMLElement | null
  if (page && inner) {
    const row = element.closest<HTMLElement>('[data-row]') ?? element
    // Uma fileira pode pedir outra altura (`data-scroll-at`): a primeira do
    // inicio fica mais baixa, com o destaque ainda a vista em cima.
    const anchor = Number(row.dataset.scrollAt ?? page.dataset.scroll) || 0
    const target = element.closest('[data-scroll-top]') ? 0 : Math.max(0, offsetWithin(row, inner) - anchor)
    inner.style.transform = `translate3d(0,${-target}px,0)`
  }
}

export function focusElement(element: HTMLElement | null, scroll = true): void {
  if (!element) return
  element.focus({ preventScroll: true })
  const row = element.closest('[data-row]')
  if (row) lastInRow.set(row, element)
  if (scroll) bringIntoView(element)
}

function rowItems(row: Element): HTMLElement[] {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-focus]')).filter(shown)
}

function hasItems(row: Element): boolean {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-focus]')).some(shown)
}

/** O item de uma fileira mais perto, na horizontal, de `x` (so le a fileira). */
function nearestInRow(row: Element, x: number): HTMLElement | null {
  const remembered = lastInRow.get(row)
  if (remembered && remembered.isConnected && shown(remembered)) return remembered
  let best: HTMLElement | null = null
  let gap = Infinity
  for (const item of rowItems(row)) {
    const rect = item.getBoundingClientRect()
    const d = Math.abs(rect.left + rect.width / 2 - x)
    if (d < gap) { gap = d; best = item }
  }
  return best
}

export function move(direction: Direction): boolean {
  const scope = layer()
  const current = document.activeElement as HTMLElement | null
  if (!current || current === document.body || !(scope as Node).contains(current)) {
    focusFirst(scope)
    return true
  }
  const nav = document.querySelector<HTMLElement>('[data-nav]')
  const inNav = nav ? nav.contains(current) : false

  if (nav && inNav) {
    if (direction === 'left') return true
    if (direction === 'right') {
      const back = lastContent && lastContent.isConnected && shown(lastContent) ? lastContent : null
      focusElement(back ?? focusables(scope).find((el) => !nav.contains(el)) ?? null)
      return true
    }
    const items = rowItems(nav)
    const next = items[items.indexOf(current) + (direction === 'down' ? 1 : -1)]
    if (next) focusElement(next, false)
    return true
  }

  const row = current.closest('[data-row]')
  if (row && (direction === 'left' || direction === 'right')) {
    const items = rowItems(row)
    const next = items[items.indexOf(current) + (direction === 'right' ? 1 : -1)]
    if (next) { focusElement(next); return true }
    if (direction === 'right') return true
  }

  // Cima/baixo entre fileiras: a vizinha na ordem do documento.
  if (row && (direction === 'up' || direction === 'down')) {
    // So a vizinha e examinada (a primeira que tiver algo focavel). Olhar os
    // cartoes de todas as fileiras a cada tecla custava centenas de leituras
    // de layout.
    const rows = Array.from(scope.querySelectorAll<HTMLElement>('[data-row]'))
    const step = direction === 'down' ? 1 : -1
    let neighbour: HTMLElement | null = null
    for (let at = rows.indexOf(row as HTMLElement) + step; at >= 0 && at < rows.length && !neighbour; at += step) {
      const candidate = rows[at]
      if ((!nav || !nav.contains(candidate)) && shown(candidate) && hasItems(candidate)) neighbour = candidate
    }
    if (neighbour) {
      const rect = current.getBoundingClientRect()
      const target = nearestInRow(neighbour, rect.left + rect.width / 2)
      if (target) { focusElement(target); return true }
    }
    // Sem fileira vizinha: talvez um botao solto (geometria abaixo).
  }

  const from = current.getBoundingClientRect()
  const pool = focusables(scope)
    .filter((el) => el !== current && (!nav || !nav.contains(el)) && (!row || !row.contains(el)))
    // Esquerda na ponta de uma fileira: so vale o que esta mesmo ao lado (o
    // teclado da busca, ao lado dos resultados). Os cartoes que outra fileira
    // ja rolou para fora da tela tambem "ficam a esquerda", e o foco pulava
    // para eles em vez de abrir o menu.
    .filter((el) => !(row && direction === 'left') || !el.closest('[data-track]'))
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => !(row && direction === 'left') || rect.right <= from.left + 1)
  const next = pickNext(from, pool, direction)
  if (next) {
    const nextRow = next.closest('[data-row]')
    focusElement(nextRow && (direction === 'up' || direction === 'down') ? (nearestInRow(nextRow, center(from).x) ?? next) : next)
    return true
  }
  if (nav && direction === 'left') {
    lastContent = current
    focusElement(nav.querySelector<HTMLElement>('[data-nav-current]') ?? rowItems(nav)[0] ?? null, false)
    return true
  }
  return false
}

/** Guarda onde a pessoa estava antes de ir ao menu (Voltar tambem leva ao menu). */
export function rememberContent(element: HTMLElement | null): void {
  if (element && element.closest('[data-nav]') === null) lastContent = element
}

/** Foca o primeiro focavel de uma area (ou o que tem `data-autofocus`). */
export function focusFirst(root: ParentNode = document): void {
  const preferred = root.querySelector<HTMLElement>('[data-autofocus]')
  if (preferred && shown(preferred)) { focusElement(preferred); return }
  const nav = document.querySelector('[data-nav]')
  const first = focusables(root).find((el) => !nav || !nav.contains(el) || root === nav)
  focusElement(first ?? null)
}

/**
 * Segurar uma seta no controle dispara dezenas de teclas por segundo; a TV
 * nao precisa animar todas. Uma a cada `ms`.
 */
export function throttleRepeat(ms: number): (event: KeyboardEvent) => boolean {
  let last = 0
  return (event) => {
    const now = performance.now()
    if (event.repeat && now - last < ms) return false
    last = now
    return true
  }
}

/** Teclas do controle Samsung (Tizen) e equivalentes de teclado para testar no PC. */
export const KEY = {
  back: [10009, 27, 8],
  playPause: [10252, 179],
  play: [415],
  pause: [19],
  stop: [413],
  rewind: [412],
  forward: [417],
} as const

export function isKey(event: KeyboardEvent, keys: readonly number[]): boolean {
  return keys.includes(event.keyCode)
}
