import { describe, expect, it } from 'vitest'
import { cueAt, parseVtt } from './vtt'

describe('parseVtt', () => {
  it('le tempos, tira tags e ordena', () => {
    const cues = parseVtt('WEBVTT\n\n2\n00:01:02.500 --> 00:01:04.000 line:90%\n<i>Olá</i> &amp; tchau\n\n1\n00:00:01.000 --> 00:00:02.000\nPrimeira\nlinha dois\n')
    expect(cues).toEqual([
      { start: 1, end: 2, text: 'Primeira\nlinha dois' },
      { start: 62.5, end: 64, text: 'Olá & tchau' },
    ])
  })

  it('aceita horas omitidas e ignora blocos sem tempo', () => {
    expect(parseVtt('WEBVTT\n\nNOTE x\n\n01:02.000 --> 01:03.000\nA')).toEqual([{ start: 62, end: 63, text: 'A' }])
  })

  it('cueAt junta as que se sobrepoem', () => {
    const cues = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nA\n\n00:00:02.000 --> 00:00:03.000\nB')
    expect(cueAt(cues, 2.5)).toBe('A\nB')
    expect(cueAt(cues, 6)).toBe('')
  })
})
