/**
 * Vidro liquido de verdade: o que esta atras da superficie e desfocado e
 * entortado nas bordas (refracao), com um brilho especular no contorno.
 *
 * Os mapas de deslocamento e de brilho sao gerados uma vez por tamanho (um
 * canvas, alguns ms) e viram um filtro SVG usado por `backdrop-filter:
 * url(#...)`. So o Chromium entende isso, e e o filtro mais caro da tela:
 * so entra no nivel de efeitos "vidro" (fx.ts) e so em superficies paradas.
 *
 * Adaptado de archisvaze/liquid-glass (commit dd9e4ac), licenca MIT:
 *
 *   MIT License
 *   Copyright (c) 2026 Archis Vaze
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit
 *   persons to whom the Software is furnished to do so, subject to the
 *   following conditions: The above copyright notice and this permission
 *   notice shall be included in all copies or substantial portions of the
 *   Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 *
 * Mudancas: so a superficie "squircle" convexa, mapas em meia resolucao
 * (a TV escala), filtros guardados por tamanho e criados sob demanda.
 */
import { useEffect, type RefObject } from 'react'

const GLASS_THICKNESS = 60
const IOR = 1.5
/** Os mapas saem com metade dos pixels: borrados de qualquer jeito. */
const MAP_SCALE = 0.5

const squircle = (x: number) => Math.pow(1 - Math.pow(1 - x, 4), 0.25)

/** Quanto a luz desvia em cada ponto da borda, de fora para dentro. */
export function refractionProfile(thickness: number, bezel: number, samples = 64): Float64Array {
  const eta = 1 / IOR
  const profile = new Float64Array(samples)
  for (let i = 0; i < samples; i++) {
    const x = i / samples
    const y = squircle(x)
    const dx = x < 1 ? 0.0001 : -0.0001
    const deriv = (squircle(x + dx) - y) / dx
    const mag = Math.sqrt(deriv * deriv + 1)
    const nx = -deriv / mag
    const ny = -1 / mag
    const k = 1 - eta * eta * (1 - ny * ny)
    if (k < 0) continue
    const sq = Math.sqrt(k)
    const rx = -(eta * ny + sq) * nx
    const ry = eta - (eta * ny + sq) * ny
    profile[i] = rx * ((y * bezel + thickness) / ry)
  }
  return profile
}

/** Percorre so a moldura arredondada (onde a luz entorta) de um retangulo w x h. */
function eachBezelPixel(w: number, h: number, r: number, bezel: number, visit: (index: number, cos: number, sin: number, fromSide: number, op: number) => void) {
  const rSq = r * r
  const r1Sq = (r + 1) ** 2
  const rBSq = Math.max(r - bezel, 0) ** 2
  const wB = w - r * 2
  const hB = h - r * 2
  for (let y1 = 0; y1 < h; y1++) {
    for (let x1 = 0; x1 < w; x1++) {
      const x = x1 < r ? x1 - r : x1 >= w - r ? x1 - r - wB : 0
      const y = y1 < r ? y1 - r : y1 >= h - r ? y1 - r - hB : 0
      const dSq = x * x + y * y
      if (dSq > r1Sq || dSq < rBSq) continue
      const dist = Math.sqrt(dSq)
      if (dist === 0) continue
      const op = dSq < rSq ? 1 : 1 - (dist - r) / (Math.sqrt(r1Sq) - r)
      if (op <= 0) continue
      visit((y1 * w + x1) * 4, x / dist, y / dist, r - dist, op)
    }
  }
}

function canvasUrl(w: number, h: number, paint: (data: Uint8ClampedArray) => void): string {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d')
  if (!context) return ''
  const image = context.createImageData(w, h)
  paint(image.data)
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

const built = new Map<string, string>()
let defs: SVGDefsElement | null = null

function svgDefs(): SVGDefsElement {
  if (defs?.isConnected) return defs
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('color-interpolation-filters', 'sRGB')
  svg.style.position = 'absolute'
  defs = document.createElementNS(ns, 'defs')
  svg.appendChild(defs)
  document.body.appendChild(svg)
  return defs
}

/**
 * O id do filtro para uma superficie de `width` x `height` com cantos `radius`
 * (todos em px de tela). Criado na primeira vez, depois reaproveitado.
 */
export function liquidFilter(width: number, height: number, radius: number, blur = 6): string {
  const w = Math.max(2, Math.round(width))
  const h = Math.max(2, Math.round(height))
  const key = `${w}x${h}r${Math.round(radius)}b${blur}`
  const known = built.get(key)
  if (known) return known
  const id = `tv-liquid-${built.size}`
  const mw = Math.max(2, Math.round(w * MAP_SCALE))
  const mh = Math.max(2, Math.round(h * MAP_SCALE))
  const r = Math.max(1, Math.floor(Math.min(radius * MAP_SCALE, mw / 2, mh / 2)))
  const bezel = Math.max(1, Math.min(r - 1, 22 * MAP_SCALE))
  const profile = refractionProfile(GLASS_THICKNESS * MAP_SCALE, bezel)
  let maxDisp = 0
  for (const value of profile) maxDisp = Math.max(maxDisp, Math.abs(value))
  maxDisp = maxDisp || 1
  const samples = profile.length
  const displacement = canvasUrl(mw, mh, (d) => {
    for (let i = 0; i < d.length; i += 4) { d[i] = 128; d[i + 1] = 128; d[i + 2] = 0; d[i + 3] = 255 }
    eachBezelPixel(mw, mh, r, bezel, (i, cos, sin, fromSide, op) => {
      const disp = profile[Math.min(((fromSide / bezel) * samples) | 0, samples - 1)] || 0
      d[i] = (128 + (-cos * disp / maxDisp) * 127 * op + 0.5) | 0
      d[i + 1] = (128 + (-sin * disp / maxDisp) * 127 * op + 0.5) | 0
    })
  })
  // Luz vindo de cima a esquerda (60 graus), como no vidro de referencia.
  const lx = Math.cos(Math.PI / 3)
  const ly = Math.sin(Math.PI / 3)
  const specular = canvasUrl(mw, mh, (d) => {
    eachBezelPixel(mw, mh, r, bezel * 2.5, (i, cos, sin, fromSide, op) => {
      const dot = Math.abs(cos * lx - sin * ly)
      const edge = Math.sqrt(Math.max(0, 1 - (1 - fromSide) ** 2))
      const coeff = dot * edge
      const col = (255 * coeff) | 0
      d[i] = col; d[i + 1] = col; d[i + 2] = col
      d[i + 3] = (col * coeff * op) | 0
    })
  })
  const scale = (maxDisp / MAP_SCALE) * 1.1
  const markup = `<filter id="${id}" x="0%" y="0%" width="100%" height="100%">
  <feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="blurred" />
  <feImage href="${displacement}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map" />
  <feDisplacementMap in="blurred" in2="map" scale="${scale.toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="displaced" />
  <feColorMatrix in="displaced" type="saturate" values="1.6" result="saturated" />
  <feImage href="${specular}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="spec" />
  <feComponentTransfer in="spec" result="specFaded"><feFuncA type="linear" slope="0.55" /></feComponentTransfer>
  <feBlend in="specFaded" in2="saturated" mode="normal" />
</filter>`
  svgDefs().insertAdjacentHTML('beforeend', markup)
  built.set(key, id)
  return id
}

/**
 * Liga o vidro liquido no elemento enquanto `on` (nivel "vidro"). Mede o
 * elemento uma vez; elementos que mudam de tamanho nao devem usar isto.
 */
export function useLiquidGlass(ref: RefObject<HTMLElement | null>, radius: number, on: boolean, blur = 6): void {
  useEffect(() => {
    const element = ref.current
    if (!element || !on) return
    const width = element.offsetWidth
    const height = element.offsetHeight
    if (width < 2 || height < 2) return
    const value = `url(#${liquidFilter(width, height, radius, blur)})`
    element.style.setProperty('--liquid', value)
    element.classList.add('is-liquid')
    return () => {
      element.style.removeProperty('--liquid')
      element.classList.remove('is-liquid')
    }
  }, [ref, radius, on, blur])
}
