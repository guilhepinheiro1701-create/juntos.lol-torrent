export interface AudioChoice { name?: string; lang?: string }

export const isPortuguese = (language: string, title = '') => /^(pt|por|pob)/i.test(language) || /portugu|brasil|brazil/i.test(title)

const isEnglish = (track: AudioChoice) => /^en/i.test(track.lang ?? '')
/** Dublagens que vem na frente do ingles nos releases indianos. */
const isIndianDub = (track: AudioChoice) => /^(hi|ta|te|ml|kn|bn|pa|mr|ur|hin|tam|tel|mal|kan|ben|pan|mar|urd)(?![a-z])/i.test(track.lang ?? '')

/**
 * A faixa com que o filme comeca. Portugues primeiro (menos quando a pessoa
 * prefere o original). Sem ele, um filme em hindi + ingles comeca em ingles, e
 * nao na dublagem que so por acaso veio primeiro no arquivo.
 */
export function chooseAudio(tracks: AudioChoice[], current: number, preferOriginal: boolean): number {
  if (!preferOriginal) {
    const pt = tracks.findIndex((track) => isPortuguese(track.lang ?? '', track.name))
    if (pt >= 0) return pt
  }
  const started = tracks[Math.max(0, current)]
  if (started && isIndianDub(started)) {
    const english = tracks.findIndex(isEnglish)
    if (english >= 0) return english
  }
  return current
}

/**
 * Dizia ser dublada, e as faixas mostram que nao e: todas com idioma e
 * nenhuma em portugues, ou nenhuma em portugues e uma num terceiro idioma
 * (espanhol, hindi...) ao lado de uma sem nome, que entao e o original.
 */
export function isFalseDub(badges: string[], tracks: AudioChoice[]): boolean {
  if (!badges.some((badge) => badge.startsWith('Dublado'))) return false
  if (honestBadges(badges, tracks).every((badge) => !badge.startsWith('Dublado'))) return true
  const known = (track: AudioChoice) => !!track.lang && track.lang !== 'und'
  return !tracks.some((track) => isPortuguese(track.lang ?? '', track.name))
    && tracks.some((track) => known(track) && !isEnglish(track))
}

/**
 * O selo vem do nome do torrent; as faixas dizem a verdade. So corrige quando
 * todas tem idioma: uma faixa sem nome pode muito bem ser o portugues.
 */
export function honestBadges(badges: string[], tracks: AudioChoice[]): string[] {
  const known = tracks.length > 0 && tracks.every((track) => track.lang && track.lang !== 'und')
  if (!known || tracks.some((track) => isPortuguese(track.lang ?? '', track.name))) return badges
  return badges.map((badge) => (badge.startsWith('Dublado') ? 'Sem áudio em português' : badge))
}
