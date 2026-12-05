/**
 * Quanto efeito a TV aguenta.
 *
 * - "vidro": vidro liquido de verdade (refracao SVG + desfoque do que esta
 *   atras), brilhos e luz ambiente. Para TVs novas.
 * - "fosco": desfoque de fundo (`backdrop-filter: blur`) sem a refracao.
 * - "leve": nenhum filtro ao vivo. O vidro e uma imagem ja desfocada do fundo
 *   (frost.ts), os brilhos sao sombras fixas. Para TVs fracas.
 * - "legado": o visual de antes do vidro, como fazem os apps grandes no nivel
 *   mais baixo de aparelho: sem animacao, sem sombra nem degrade de tela
 *   inteira, imagens menores e so as fileiras perto do foco montadas
 *   (docs/tv-legado.md). Para a TV de 2021.
 *
 * Em "Automatico" (o padrao), a TV e medida: navegadores antigos (Tizen 6, o
 * Chromium 76 das Samsung 2021) ja comecam no leve; os outros passam por um
 * teste de 1 s com uma superficie de vidro na tela. Depois, se a navegacao
 * ficar lenta de verdade, o nivel desce sozinho e fica guardado.
 */
import { useSyncExternalStore } from 'react'
import { liquidFilter } from './liquidGlass'
import { setSmallArt } from './art'

export type FxTier = 'glass' | 'frost' | 'lite' | 'legacy'
export type FxChoice = 'auto' | 'full' | 'lite' | 'legacy'

/** v2: a medida antiga (v1) mandava a TV de 2021 para o leve; agora e o legado. */
const STORE = 'ss.tv.fx.v2'
const ORDER: FxTier[] = ['glass', 'frost', 'lite', 'legacy']
/** Chromium antes disto (Tizen 6.5 e anteriores) nem e testado. */
const MIN_CHROMIUM = 90

interface Saved { ua: string; tier: FxTier; why: string }

let tier: FxTier = 'lite'
let choice: FxChoice = 'auto'
let why = ''
const listeners = new Set<() => void>()

function apply(next: FxTier, reason: string) {
  tier = next
  why = reason
  const root = document.documentElement
  for (const name of ORDER) root.classList.toggle(`fx-${name}`, name === next)
  // O legado tambem tem tudo o que o leve desliga.
  if (next === 'legacy') root.classList.add('fx-lite')
  setSmallArt(next === 'legacy')
  listeners.forEach((listener) => listener())
}

function readSaved(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null
    return saved && saved.ua === navigator.userAgent && ORDER.includes(saved.tier) ? saved : null
  } catch {
    return null
  }
}

function save(next: FxTier, reason: string) {
  try { localStorage.setItem(STORE, JSON.stringify({ ua: navigator.userAgent, tier: next, why: reason })) } catch {}
}

/** A versao do Chromium pelo user agent (Tizen poe a versao sem "Chrome/"). */
export function chromiumMajor(ua: string): number | null {
  const chrome = /Chrom(?:e|ium)\/(\d+)/.exec(ua)
  if (chrome) return Number(chrome[1])
  const tizen = /\b(\d{2,3})\.0\.\d+\.\d+\/\d+\.\d+ TV\b/.exec(ua)
  return tizen ? Number(tizen[1]) : null
}

/** O nivel por frame medido: p75 dos intervalos com a superficie de teste. */
export function tierForFrames(intervals: number[]): FxTier {
  if (intervals.length === 0) return 'lite'
  const sorted = intervals.slice().sort((a, b) => a - b)
  const p75 = sorted[Math.floor(sorted.length * 0.75)]
  if (p75 <= 19) return 'glass'
  if (p75 <= 26) return 'frost'
  return 'lite'
}

function frames(count: number, each?: (n: number) => void): Promise<number[]> {
  return new Promise((resolve) => {
    const out: number[] = []
    let last = 0
    const tick = (now: number) => {
      if (last) out.push(now - last)
      last = now
      each?.(out.length)
      if (out.length < count) requestAnimationFrame(tick)
      else resolve(out)
    }
    requestAnimationFrame(tick)
  })
}

/** Uma superficie de vidro grande andando pela tela durante ~1 s. */
async function probe(): Promise<FxTier> {
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  const s = box.style
  s.position = 'fixed'; s.top = '120px'; s.left = '0'; s.width = '560px'; s.height = '760px'
  s.borderRadius = '40px'; s.zIndex = '1000'; s.pointerEvents = 'none'
  // Por cima de tudo (para o filtro ser calculado de verdade), mas invisivel.
  s.opacity = '0.02'
  s.background = 'rgba(255,255,255,0.04)'
  const filter = `url(#${liquidFilter(560, 760, 40)}) blur(1px)`
  s.setProperty('backdrop-filter', filter)
  s.setProperty('-webkit-backdrop-filter', filter)
  document.body.appendChild(box)
  try {
    await frames(6)
    return tierForFrames(await frames(48, (n) => { s.transform = `translate3d(${(n % 24) * 20}px,0,0)` }))
  } finally {
    box.remove()
  }
}

/** Le a escolha e decide o nivel; o teste so roda quando precisa. */
export function startFx(next: FxChoice): void {
  choice = next
  if (next === 'full') { apply('glass', 'escolhido: completos'); return }
  if (next === 'lite') { apply('lite', 'escolhido: leves'); return }
  if (next === 'legacy') { apply('legacy', 'escolhido: legado'); return }
  const saved = readSaved()
  if (saved) { apply(saved.tier, saved.why); return }
  const major = chromiumMajor(navigator.userAgent)
  if (major !== null && major < MIN_CHROMIUM) {
    apply('legacy', `navegador antigo (Chromium ${major})`)
    save('legacy', why)
    return
  }
  // Ate medir, o meio-termo. O teste espera a tela de abertura assentar.
  apply('frost', 'medindo')
  window.setTimeout(() => {
    if (choice !== 'auto') return
    void probe().then((measured) => {
      if (choice !== 'auto') return
      apply(measured, `medido no aparelho (${measured})`)
      save(measured, why)
    })
  }, 2500)
}

/**
 * Vigia a navegacao: depois de cada tecla, mede os quadros por 700 ms. Se a
 * maioria das ultimas 12 janelas ficou abaixo de 30 quadros por segundo, desce
 * um nivel (so em Automatico) e guarda.
 */
export function watchSlowness(): () => void {
  const windows: boolean[] = []
  let measuring = false
  const onKey = () => {
    if (measuring || choice !== 'auto' || tier === 'legacy') return
    measuring = true
    const start = performance.now()
    let count = 0
    const tick = (now: number) => {
      count++
      if (now - start < 700) { requestAnimationFrame(tick); return }
      measuring = false
      const fps = (count * 1000) / (now - start)
      windows.push(fps < 30)
      if (windows.length > 12) windows.shift()
      if (windows.length === 12 && windows.filter(Boolean).length >= 8) {
        const lower = ORDER[ORDER.indexOf(tier) + 1]
        windows.length = 0
        if (lower) {
          apply(lower, `navegacao lenta, desceu para ${lower}`)
          save(lower, why)
        }
      }
    }
    requestAnimationFrame(tick)
  }
  window.addEventListener('keydown', onKey, true)
  return () => window.removeEventListener('keydown', onKey, true)
}

export function fxTier(): FxTier { return tier }
export function fxReason(): string { return why }

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useFxTier(): FxTier {
  return useSyncExternalStore(subscribe, fxTier, fxTier)
}

/** Esquece a medida (Configuracoes > Efeitos > Automatico mede de novo). */
export function forgetMeasure(): void {
  try { localStorage.removeItem(STORE) } catch {}
}

/** Leve ou legado: nada de luz ambiente nem brilho colorido. */
export function isLowTier(value: FxTier): boolean {
  return value === 'lite' || value === 'legacy'
}
