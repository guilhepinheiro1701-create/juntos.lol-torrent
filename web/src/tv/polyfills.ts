/**
 * O que o codigo compartilhado com o site usa e o Chromium 76 (TV Samsung
 * 2021) nao tem. Sintaxe nova o build ja rebaixa; isto e a parte de API.
 */
/* eslint-disable no-extend-native */
const define = (target: object, name: string, value: unknown) => {
  if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true })
}

define(String.prototype, 'replaceAll', function replaceAll(this: string, search: string | RegExp, replacement: string) {
  if (search instanceof RegExp) return this.replace(search, replacement)
  return this.split(search).join(replacement)
})
define(Array.prototype, 'at', function at<T>(this: T[], index: number) {
  const i = Math.trunc(index) || 0
  return this[i < 0 ? this.length + i : i]
})
define(String.prototype, 'at', function at(this: string, index: number) {
  const i = Math.trunc(index) || 0
  return this.charAt(i < 0 ? this.length + i : i) || undefined
})
define(Array.prototype, 'findLast', function findLast<T>(this: T[], fn: (v: T, i: number, a: T[]) => boolean) {
  for (let i = this.length - 1; i >= 0; i -= 1) if (fn(this[i], i, this)) return this[i]
  return undefined
})
define(Array.prototype, 'findLastIndex', function findLastIndex<T>(this: T[], fn: (v: T, i: number, a: T[]) => boolean) {
  for (let i = this.length - 1; i >= 0; i -= 1) if (fn(this[i], i, this)) return i
  return -1
})
define(Object, 'hasOwn', (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(object, key))
define(Promise, 'any', <T>(values: Iterable<T | PromiseLike<T>>) => new Promise<T>((resolve, reject) => {
  const list = Array.from(values)
  let pending = list.length
  if (pending === 0) { reject(new Error('All promises were rejected')); return }
  for (const value of list) {
    Promise.resolve(value).then(resolve, () => { pending -= 1; if (pending === 0) reject(new Error('All promises were rejected')) })
  }
}))
if (typeof globalThis.structuredClone !== 'function') {
  ;(globalThis as { structuredClone?: unknown }).structuredClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
}
if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  define(crypto, 'randomUUID', () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  })
}
if (typeof AbortSignal !== 'undefined') {
  define(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), ms)
    return controller.signal
  })
  define(AbortSignal, 'any', (signals: AbortSignal[]) => {
    const controller = new AbortController()
    for (const signal of signals) {
      if (signal.aborted) { controller.abort(signal.reason); break }
      signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
    }
    return controller.signal
  })
}
if (typeof Element !== 'undefined' && !('replaceChildren' in Element.prototype)) {
  define(Element.prototype, 'replaceChildren', function replaceChildren(this: Element, ...nodes: Array<Node | string>) {
    while (this.firstChild) this.removeChild(this.firstChild)
    this.append(...nodes)
  })
}
// `keepalive` no fetch: o navegador da TV (Tizen) descarta esses pedidos em
// silencio. Eram exatamente os que liberam fontes perdedoras e avisam que o
// video foi fechado - sem eles o PC seguia baixando e preparando o titulo
// anterior, e o seguinte nao abria. A pagina da TV nunca fecha no meio de um
// pedido que importe, entao sem keepalive e o certo aqui.
if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const original = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (init && init.keepalive) {
      const { keepalive: _drop, ...rest } = init
      return original(input, rest)
    }
    return original(input, init)
  }) as typeof window.fetch
}
export {}
