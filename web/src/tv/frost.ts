/**
 * Vidro pre-renderizado (nivel "leve" de fx.ts): em vez de desfocar o fundo a
 * cada quadro, a arte do destaque e desfocada uma vez, num canvas pequeno, e
 * vira a imagem de fundo das superficies de vidro, alinhada com a tela. Para a
 * GPU e so mais uma imagem; para quem olha, e vidro fosco sobre a arte.
 */
import { useEffect, type RefObject } from 'react'
import { coverCrop } from './media'

const W = 320
const H = 180

let current: string | null = null
const listeners = new Set<(url: string | null) => void>()

/** Quanto o destaque precisa ficar parado antes de o vidro ser refeito. */
const QUIET_MS = 1200
let later = 0
let waiting: HTMLImageElement | null = null

type IdleWindow = Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }

/**
 * Pede o vidro de uma arte nova, sem pressa. Desfocar e codificar a imagem
 * leva ~100 ms numa TV lenta: feito a cada destaque, caia justo na proxima
 * tecla. Agora so quando o destaque fica parado, num momento ocioso, ou na
 * hora se o menu abrir antes disso (flushFrost).
 */
export function frostLater(image: HTMLImageElement): void {
  waiting = image
  window.clearTimeout(later)
  later = window.setTimeout(() => {
    const idle = (window as IdleWindow).requestIdleCallback
    if (idle) idle(flushFrost, { timeout: 2000 })
    else flushFrost()
  }, QUIET_MS)
}

/** Faz agora o vidro que estava esperando, se houver. */
export function flushFrost(): void {
  window.clearTimeout(later)
  const image = waiting
  waiting = null
  if (image) frostFrom(image)
}

/** Desenha a arte desfocada. */
export function frostFrom(image: HTMLImageElement): void {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const context = canvas.getContext('2d')
    if (!context || image.naturalWidth === 0) return
    const crop = coverCrop(image.naturalWidth, image.naturalHeight, W / H)
    // ~36 px de desfoque na tela de 1920.
    context.filter = 'blur(6px) saturate(1.5) brightness(0.8)'
    context.drawImage(image, crop.x, crop.y, crop.w, crop.h, -12, -12, W + 24, H + 24)
    const url = canvas.toDataURL('image/jpeg', 0.72)
    if (url === current) return
    current = url
    listeners.forEach((listener) => listener(url))
  } catch {
    // Imagem de outra origem sem CORS: fica o vidro liso.
  }
}

/**
 * Poe o fundo fosco em `ref`, alinhado com a tela: o elemento precisa ficar
 * parado em `left`/`top` (px de tela) enquanto mostra o vidro.
 */
export function useFrost(ref: RefObject<HTMLElement | null>, on: boolean, left: number, top: number): void {
  useEffect(() => {
    const element = ref.current
    if (!element || !on) return
    // Numa variavel: o CSS desenha a imagem por baixo do conteudo (::before)
    // e a apaga quando o vidro de verdade entra por cima.
    element.style.setProperty('--frost-pos', `${-left}px ${-top}px`)
    const show = (url: string | null) => {
      if (url) element.style.setProperty('--frost', `url("${url}")`)
      else element.style.removeProperty('--frost')
    }
    show(current)
    listeners.add(show)
    // O menu abriu antes de o vidro novo ficar pronto: faz agora.
    const nav = element.parentElement
    nav?.addEventListener('focusin', flushFrost)
    return () => {
      listeners.delete(show)
      nav?.removeEventListener('focusin', flushFrost)
      element.style.removeProperty('--frost')
    }
  }, [ref, on, left, top])
}
