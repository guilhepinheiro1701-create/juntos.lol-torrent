/**
 * Navegacao por controle remoto: as setas levam o foco ao item focavel mais
 * proximo naquela direcao, pela geometria da tela (o mesmo principio da
 * "spatial navigation" das TVs).
 *
 * - Focavel e o que tem `data-focus`. Fora da tela ativa (`data-screen` sem
 *   `data-active`) nada conta.
 * - Cada fileira (`data-row`) lembra o ultimo item focado: descer e subir de
 *   volta devolve o foco ao mesmo cartao, como nas plataformas de streaming.
 * - A rolagem acompanha: a fileira anda para o item ficar a esquerda, e a
 *   pagina rola para a fileira ficar no terco de cima.
 */
export type Direction = 'up' | 'down' | 'left' | 'right'

const lastInRow = new WeakMap<Element, HTMLElement>()
let lastContent: HTMLElement | null = null

function visible(element: HTMLElement): boolean {
  if (element.getAttribute('aria-hidden') === 'true' || (element as HTMLButtonElement).disabled) return false
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

export function focusables(root: ParentNode = document): HTMLElement[] {
  const scope = (root === document ? document.querySelector('[data-layer-top]') ?? document : root) as ParentNode
  return Array.from(scope.querySelectorAll<HTMLElement>('[data-focus]')).filter(visible)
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

export function focusElement(element: HTMLElement | null, scroll = true): void {
  if (!element) return
  element.focus({ preventScroll: true })
  const row = element.closest('[data-row]')
  if (row) lastInRow.set(row, element)
  if (scroll) bringIntoView(element)
}

function bringIntoView(element: HTMLElement) {
  const track = element.closest<HTMLElement>('[data-track]')
  if (track) {
    const pad = Number(track.dataset.track) || 0
    const first = track.firstElementChild as HTMLElement | null
    const item = (element.parentElement === track ? element : element.closest<HTMLElement>('[data-track] > *')) ?? element
    const target = item.offsetLeft - (first ? first.offsetLeft : 0) - pad
    track.style.transform = `translate3d(${-Math.max(0, target)}px,0,0)`
  }
  const page = element.closest<HTMLElement>('[data-scroll]')
  if (page) {
    const row = element.closest<HTMLElement>('[data-row]') ?? element
    const anchor = Number(page.dataset.scroll) || 0
    const pageRect = page.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const top = element.closest('[data-scroll-top]') ? 0 : page.scrollTop + rowRect.top - pageRect.top - anchor
    page.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }
}

export function move(direction: Direction): boolean {
  const all = focusables()
  if (all.length === 0) return false
  const current = document.activeElement as HTMLElement | null
  if (!current || !all.includes(current)) {
    focusElement(all[0])
    return true
  }
  const fromRect = current.getBoundingClientRect()
  const currentRow = current.closest('[data-row]')
  // Dentro da fileira, esquerda/direita andam pela ordem dos itens (mais
  // previsivel que geometria quando a fileira desliza).
  if (currentRow && (direction === 'left' || direction === 'right')) {
    const items = Array.from(currentRow.querySelectorAll<HTMLElement>('[data-focus]')).filter((el) => all.includes(el))
    const index = items.indexOf(current)
    const next = items[index + (direction === 'right' ? 1 : -1)]
    if (next) { focusElement(next); return true }
    if (direction === 'right') return true
  }
  // O menu lateral (`data-nav`) e um mundo a parte: so se entra nele pela
  // esquerda, caindo na secao atual, e ao sair pela direita o foco volta ao
  // cartao onde a pessoa estava.
  const nav = document.querySelector<HTMLElement>('[data-nav]')
  const inNav = nav ? nav.contains(current) : false
  if (nav && inNav) {
    if (direction === 'right') {
      const back = lastContent && lastContent.isConnected && all.includes(lastContent) ? lastContent : null
      const target = back ?? pickNext(fromRect, all.filter((el) => !nav.contains(el)).map((el) => ({ el, rect: el.getBoundingClientRect() })), 'right')
      if (target) focusElement(target)
      return true
    }
    if (direction === 'left') return true
  }
  const pool = all.filter((el) => el !== current && (!nav || inNav || !nav.contains(el)))
  let next = pickNext(fromRect, pool.map((el) => ({ el, rect: el.getBoundingClientRect() })), direction)
  if (!next && nav && !inNav && direction === 'left') {
    lastContent = current
    const here = nav.querySelector<HTMLElement>('[data-nav-current]') ?? focusables(nav)[0] ?? null
    focusElement(here)
    return true
  }
  if (!next) return false
  const row = next.closest('[data-row]')
  if (row && row !== currentRow && (direction === 'up' || direction === 'down')) {
    const remembered = lastInRow.get(row)
    if (remembered && remembered.isConnected && all.includes(remembered)) next = remembered
  }
  focusElement(next)
  return true
}

/** Guarda onde a pessoa estava antes de ir ao menu (Voltar tambem leva ao menu). */
export function rememberContent(element: HTMLElement | null): void {
  if (element && element.closest('[data-nav]') === null) lastContent = element
}

/** Foca o primeiro focavel de uma area (ou o que tem `data-autofocus`). */
export function focusFirst(root: ParentNode = document): void {
  const preferred = root.querySelector<HTMLElement>('[data-autofocus]')
  if (preferred && visible(preferred)) { focusElement(preferred); return }
  const [first] = focusables(root)
  focusElement(first ?? null)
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
