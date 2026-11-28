export interface TvCue { start: number; end: number; text: string }

function seconds(stamp: string): number {
  const parts = stamp.trim().split(':')
  let total = 0
  for (const part of parts) total = total * 60 + Number(part.replace(',', '.'))
  return Number.isFinite(total) ? total : NaN
}

/**
 * Le um WebVTT em cues simples (segundos, texto sem tags). A TV desenha a
 * legenda numa camada propria: os tempos sao do filme inteiro, e o video toca
 * uma regiao que pode comecar no meio, entao o <track> do navegador erraria.
 */
export function parseVtt(source: string): TvCue[] {
  const cues: TvCue[] = []
  const blocks = source.replace(/\r/g, '').split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n')
    const timing = lines.findIndex((line) => line.includes('-->'))
    if (timing < 0) continue
    const [from, rest] = lines[timing].split('-->')
    const to = rest.trim().split(/\s+/)[0]
    const start = seconds(from)
    const end = seconds(to)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const text = lines.slice(timing + 1).join('\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .trim()
    if (text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}

export function cueAt(cues: TvCue[], time: number): string {
  const out: string[] = []
  for (const cue of cues) {
    if (cue.start > time) break
    if (cue.end >= time) out.push(cue.text)
  }
  return out.join('\n')
}
