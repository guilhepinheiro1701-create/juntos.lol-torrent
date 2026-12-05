/**
 * Medidas da propria TV, mandadas ao servidor de casa (so numeros, nada do
 * que se assiste): quanto cada tecla demora ate a tela mudar, as tarefas
 * longas, os quadros lentos depois das teclas e o tempo de abertura. E o que
 * mostra como o app anda na TV de verdade, que o emulador do PC nao imita.
 *
 * Um resumo por minuto de uso (nada parado), para /api/tv/telemetry.
 */
import { fxTier } from './fx'

const EVERY_MS = 60_000
/** Uma tecla "lenta" e mais que isto ate o quadro. */
const SLOW_FRAME_MS = 34

let keys: number[] = []
let longTasks: number[] = []
let frames = 0
let slowFrames = 0
const marks: Record<string, number> = {}

export function markTelemetry(name: string, ms: number): void {
  marks[name] = Math.round(ms)
}

function pct(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))])
}

function send(): void {
  if (keys.length === 0 && Object.keys(marks).length === 0) return
  const body = {
    ua: navigator.userAgent.slice(0, 200),
    tier: fxTier(),
    keys: keys.length,
    keyP50: pct(keys, 0.5),
    keyP90: pct(keys, 0.9),
    keyMax: Math.round(Math.max(0, ...keys)),
    longTasks: longTasks.length,
    longMs: Math.round(longTasks.reduce((a, b) => a + b, 0)),
    longMax: Math.round(Math.max(0, ...longTasks)),
    frames,
    slowFrames,
    marks: { ...marks },
  }
  keys = []
  longTasks = []
  frames = 0
  slowFrames = 0
  for (const name of Object.keys(marks)) delete marks[name]
  try {
    void fetch('/api/tv/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {})
  } catch {}
}

/** Comeca a medir (uma vez, na abertura). */
export function startTelemetry(): void {
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push(entry.duration)
    }).observe({ entryTypes: ['longtask'] })
  } catch {}
  let watchingUntil = 0
  let last = 0
  const tick = (now: number) => {
    if (last) {
      frames += 1
      if (now - last > SLOW_FRAME_MS) slowFrames += 1
    }
    last = now
    if (now < watchingUntil) requestAnimationFrame(tick)
    else last = 0
  }
  window.addEventListener('keydown', (event) => {
    const start = performance.now()
    // Da tecla ate o primeiro quadro desenhado depois dela.
    requestAnimationFrame(() => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => keys.push(performance.now() - start)
      channel.port2.postMessage(0)
    })
    const idle = watchingUntil < start
    watchingUntil = start + 1000
    if (idle) requestAnimationFrame(tick)
    void event
  }, true)
  window.setInterval(send, EVERY_MS)
  window.addEventListener('pagehide', send)
}

/** Marca quanto a primeira capa demorou a aparecer depois de `since`. */
export function markFirstCover(name: string, since: number): void {
  const look = () => {
    const now = performance.now()
    if (document.querySelector('.tv-row .tv-img.is-in')) { markTelemetry(name, now - since); return }
    if (now - since < 20_000) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}
