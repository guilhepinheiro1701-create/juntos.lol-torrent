import { describe, expect, it } from 'vitest'
import { pickNext } from './focus'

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
