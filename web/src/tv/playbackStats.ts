/**
 * Por que o video engasgou, em numeros, para o log do proprio servidor: daqui
 * nao da para ver a TV, e "travou" pode ser a rede, o torrent ou o
 * decodificador dela. Vai junto do aviso de posicao. Nao leva titulo nem
 * endereco, so o formato e as contagens.
 */
export interface PlaybackReport {
  width: number
  height: number
  codecs: string
  frames: number
  dropped: number
  /** Dos perdidos, quantos com a barra na tela (o vidro sobre o video pesa). */
  droppedWithBar: number
  aheadMs: number
  /** Paradas sem video guardado (rede, torrent ou preparo). */
  starved: number
  /** Paradas com video guardado: quem nao acompanhou foi a TV. */
  hiccups: number
  /** Vezes em que a TV recusou mais video por falta de memoria. */
  bufferFull: number
  /** O trecho que chegou mais devagar e a mediana deles, em kbit/s. */
  slowestKbps: number
  medianKbps: number
  /** Quanto a TV demora para receber um trecho de video, em ms. */
  appendMedianMs: number
  appendMaxMs: number
  /** Pausas curtas da imagem, e quantas logo depois de um trecho entrar. */
  hitches: number
  hitchesAfterAppend: number
  /** Vezes em que a pagina ficou presa por mais de 150 ms. */
  blocked: number
  /** O que esta tela alcanca na TV (o 4K nativo da Samsung e o AVPlay). */
  tizen: boolean
  avplay: boolean
}

/** Com isto guardado a frente, parar nao foi falta de video. */
export const HICCUP_AHEAD_S = 2

/** De quanto em quanto tempo a imagem e conferida. */
export const PACE_MS = 250
/** Uma pausa ate este tempo depois de um trecho entrar e contada a parte. */
const AFTER_APPEND_MS = 600

/** Video pesado para a TV: pela imagem ou, antes dela, pela taxa da lista. */
export function isHeavyVideo(size: { width?: number; height?: number; bitrate?: number }): boolean {
  return (size.width ?? 0) >= 2560 || (size.height ?? 0) >= 1400 || (size.bitrate ?? 0) >= 12_000_000
}

export class PlaybackStats {
  private starved = 0
  private hiccups = 0
  private bufferFull = 0
  private droppedWithBar = 0
  private lastDropped = 0
  private kbps: number[] = []
  private appends: number[] = []
  private appendStart = 0
  private appendEnd = -Infinity
  private hitches = 0
  private hitchesAfterAppend = 0
  private blocked = 0
  private pace: { at: number; frames: number } | null = null
  codecs = ''

  /** Uma parada no meio do filme. Devolve true se foi so a TV, sem faltar video. */
  stalled(aheadS: number): boolean {
    if (aheadS >= HICCUP_AHEAD_S) { this.hiccups += 1; return true }
    this.starved += 1
    return false
  }

  noteBufferFull() { this.bufferFull += 1 }

  fragment(bytes: number, ms: number) {
    // Trechos minusculos (audio, legendas) medem a ida e volta, nao a vazao.
    if (bytes < 100_000 || ms <= 0) return
    this.kbps.push(Math.round((bytes * 8) / ms))
    if (this.kbps.length > 60) this.kbps.shift()
  }

  appending(now: number) { this.appendStart = now }

  appended(now: number) {
    if (this.appendStart === 0) return
    this.appends.push(now - this.appendStart)
    if (this.appends.length > 60) this.appends.shift()
    this.appendStart = 0
    this.appendEnd = now
  }

  /**
   * Chamado a cada PACE_MS. Com o filme andando, menos da metade dos quadros
   * que 24 por segundo pedem e uma pausa que se ve. `playing` falso (pausa,
   * salto, espera) recomeca a conta.
   */
  paced(now: number, frames: number, playing: boolean) {
    const before = this.pace
    this.pace = playing ? { at: now, frames } : null
    if (!playing || !before) return
    const elapsed = now - before.at
    // A pagina presa atrasa a conferencia: nao da para saber quando parou.
    if (elapsed > PACE_MS + 150) { this.blocked += 1; return }
    if (elapsed < PACE_MS / 2 || frames < before.frames) return
    if (frames - before.frames < (elapsed / 1000) * 24 * 0.5) {
      this.hitches += 1
      if (this.appendStart > 0 || now - this.appendEnd <= AFTER_APPEND_MS) this.hitchesAfterAppend += 1
    }
  }

  /** Chamado de tempo em tempo, para separar os quadros perdidos com a barra aberta. */
  sample(dropped: number, barVisible: boolean) {
    if (barVisible && dropped > this.lastDropped) this.droppedWithBar += dropped - this.lastDropped
    this.lastDropped = dropped
  }

  report(video: HTMLVideoElement, aheadS: number): PlaybackReport {
    const quality = video.getVideoPlaybackQuality?.()
    const sorted = this.kbps.slice().sort((a, b) => a - b)
    const appends = this.appends.slice().sort((a, b) => a - b)
    const tv = window as unknown as { tizen?: unknown; webapis?: { avplay?: unknown } }
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      codecs: this.codecs.replace(/[^A-Za-z0-9.,_-]/g, '').slice(0, 60),
      frames: quality?.totalVideoFrames ?? 0,
      dropped: quality?.droppedVideoFrames ?? 0,
      droppedWithBar: this.droppedWithBar,
      aheadMs: Math.max(0, Math.round(aheadS * 1000)),
      starved: this.starved,
      hiccups: this.hiccups,
      bufferFull: this.bufferFull,
      slowestKbps: sorted[0] ?? 0,
      medianKbps: sorted[Math.floor(sorted.length / 2)] ?? 0,
      appendMedianMs: Math.round(appends[Math.floor(appends.length / 2)] ?? 0),
      appendMaxMs: Math.round(appends[appends.length - 1] ?? 0),
      hitches: this.hitches,
      hitchesAfterAppend: this.hitchesAfterAppend,
      blocked: this.blocked,
      tizen: typeof tv.tizen !== 'undefined',
      avplay: typeof tv.webapis?.avplay !== 'undefined',
    }
  }
}
