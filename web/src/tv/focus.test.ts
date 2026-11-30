import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { move, pickNext } from './focus'

const rect = (x: number, y: number, w = 100, h = 100) => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({}) }) as DOMRect
const el = (name: string) => ({ name }) as unknown as HTMLElement

describe('pickNext', () => {
  const a = el('a'); const b = el('b'); const c = el('c'); const d = el('d')
  const items = [
    { el: a, rect: rect(200, 0) },
    { el: b, rect: rect(0, 200) },
    { el: c, rect: rect(400, 200) },
    { el: d, rect: rect(220, 400) },
  ]
  it('vai para o mais proximo na direcao, preferindo o alinhado', () => {
    expect(pickNext(rect(200, 200), items, 'up')).toBe(a)
    expect(pickNext(rect(200, 200), items, 'down')).toBe(d)
    expect(pickNext(rect(200, 200), items, 'left')).toBe(b)
    expect(pickNext(rect(200, 200), items, 'right')).toBe(c)
  })
  it('nada na direcao devolve null', () => {
    expect(pickNext(rect(200, 0), [{ el: d, rect: rect(220, 400) }], 'up')).toBeNull()
  })
})

describe('move between rows', () => {
  const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
  let reads: string[] = []
  beforeEach(() => {
    reads = []
    // jsdom has no layout: shown unless inside something marked as hidden.
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) { reads.push(this.id); return this.closest('[data-gone]') ? null : document.body },
    })
    document.body.innerHTML = `
      <div data-layer-top>
        <nav data-nav data-row><button data-focus id="menu"></button></nav>
        <div data-row id="r1"><button data-focus id="a1"></button><button data-focus id="a2"></button></div>
        <div data-row id="r2"><span>carregando</span></div>
        <div data-gone><div data-row id="r3"><button data-focus id="c1"></button></div></div>
        <div data-row id="r4"><button data-focus id="d1"></button><button data-focus id="d2"></button></div>
        <div data-row id="r5"><button data-focus id="e1"></button></div>
      </div>`
  })
  afterEach(() => {
    document.body.innerHTML = ''
    if (offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent)
  })
  const at = () => document.activeElement?.id

  it('skips empty and hidden rows, never enters the menu, and comes back to the same item', () => {
    document.getElementById('a2')?.focus()
    move('left'); move('right')
    expect(at()).toBe('a2')
    move('down')
    expect(at()).toBe('d1')
    move('up')
    expect(at()).toBe('a2')
    move('up')
    expect(at()).not.toBe('menu')
  })

  it('opens the menu from the first card, even with another row scrolled off to the left', () => {
    document.body.innerHTML = `
      <div data-layer-top>
        <nav data-nav data-row><button data-focus data-nav-current id="menu"></button></nav>
        <div data-row><div data-track="0"><button data-focus id="s1"></button><button data-focus id="s2"></button></div></div>
        <div data-row><div data-track="0"><button data-focus id="f1"></button><button data-focus id="f2"></button></div></div>
      </div>`
    const place = (id: string, x: number, y: number) => {
      const target = document.getElementById(id) as HTMLElement
      target.getBoundingClientRect = () => rect(x, y)
    }
    place('menu', 0, 0); place('s1', -600, 100); place('s2', -300, 100); place('f1', 150, 400); place('f2', 300, 400)
    document.getElementById('f1')?.focus()
    move('left')
    expect(at()).toBe('menu')
    move('right')
    expect(at()).toBe('f1')
  })

  it('still goes left to something beside a row, like the search keyboard', () => {
    document.body.innerHTML = `
      <div data-layer-top>
        <nav data-nav data-row><button data-focus id="menu"></button></nav>
        <div data-row><button data-focus id="key"></button></div>
        <div data-row><button data-focus id="result"></button></div>
      </div>`
    document.getElementById('key')!.getBoundingClientRect = () => rect(150, 120)
    document.getElementById('result')!.getBoundingClientRect = () => rect(700, 100)
    document.getElementById('result')?.focus()
    move('left')
    expect(at()).toBe('key')
  })

  it('does not look at the rows beyond the next one', () => {
    document.getElementById('a1')?.focus()
    reads = []
    move('down')
    expect(at()).toBe('d1')
    expect(reads).not.toContain('e1')
    expect(reads).not.toContain('r5')
  })
})
