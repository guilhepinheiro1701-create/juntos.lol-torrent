/**
 * As imagens do catalogo. As do TMDB vem do proprio servidor, que guarda cada
 * uma (internal/httpapi/art.go); sem ele, direto da internet, como antes.
 */
export type ArtSize = 'w185' | 'w342' | 'w500' | 'w780' | 'w1280'

const TMDB = /^https?:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\/([A-Za-z0-9]{8,64}\.(?:jpg|png|webp))$/
const LOCAL = /^\/art\/(w\d+)\/([A-Za-z0-9.]+)$/

/**
 * O tamanho que a TV precisa de cada imagem. O catalogo manda fundos em
 * "original" (ate 4K): decodificar isso a cada foco era o que travava.
 */
/**
 * No legado, cada imagem vem um degrau menor (como os apps grandes fazem nos
 * aparelhos fracos): menos bytes, decodificacao mais rapida e menos memoria
 * de video ocupada pelas capas que estao na tela.
 */
const SMALLER: Record<ArtSize, ArtSize> = { w185: 'w185', w342: 'w185', w500: 'w342', w780: 'w500', w1280: 'w780' }
let small = false
export function setSmallArt(on: boolean): void {
  small = on
}

export function sized(url: string | undefined, wanted: ArtSize): string | undefined {
  if (!url) return url
  const size = small ? SMALLER[wanted] : wanted
  const file = TMDB.exec(url)?.[1]
  if (file) return `/art/${size}/${file}`
  return url.replace(/(image\.tmdb\.org\/t\/p\/)(original|w\d+)\//, `$1${size}/`)
}

/** O endereco na internet de uma imagem do servidor; nada para as outras. */
export function direct(url: string): string | null {
  const local = LOCAL.exec(url)
  return local ? `https://image.tmdb.org/t/p/${local[1]}/${local[2]}` : null
}

/** Quantas imagens ficam baixadas, a espera da vez. */
const KEEP = 24
const ready = new Map<string, Promise<HTMLImageElement | null>>()

function download(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image'))
    image.src = url
  })
}

/**
 * So baixa. Decodificar junto (image.decode()) as artes que talvez aparecam
 * prendia a tela: cada uma ocupa uns 4 MB e passa na frente dos cartoes.
 */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  let pending = ready.get(url)
  if (pending) ready.delete(url)
  else {
    pending = download(url).catch(() => {
      const other = direct(url)
      return other ? download(other) : null
    }).catch(() => null)
    void pending.then((image) => { if (!image) ready.delete(url) })
  }
  ready.set(url, pending)
  for (const oldest of ready.keys()) {
    if (ready.size <= KEEP) break
    ready.delete(oldest)
  }
  return pending
}

/**
 * A cor que mais se destaca na arte, clara o bastante para brilhar em volta
 * de um cartao. Nada quando a imagem e quase cinza.
 */
export function tintOf(pixels: ArrayLike<number>): [number, number, number] | null {
  let r = 0, g = 0, b = 0, weight = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const max = Math.max(pixels[i], pixels[i + 1], pixels[i + 2])
    const min = Math.min(pixels[i], pixels[i + 1], pixels[i + 2])
    // Cinza, preto e branco nao dizem nada sobre o titulo.
    if (max < 40 || max - min < 24) continue
    const w = ((max - min) / max) * (max - min)
    r += pixels[i] * w; g += pixels[i + 1] * w; b += pixels[i + 2] * w
    weight += w
  }
  if (weight === 0) return null
  const color = [r / weight, g / weight, b / weight]
  const lift = 235 / Math.max(...color)
  return color.map((c) => Math.round(Math.min(255, c * lift))) as [number, number, number]
}

/** A cor de uma imagem ja carregada; nada se ela veio de outra origem. */
export function tintOfImage(image: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 16
    canvas.height = 9
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(image, 0, 0, 16, 9)
    const tint = tintOf(context.getImageData(0, 0, 16, 9).data)
    return tint ? `rgba(${tint.join(', ')}, 0.6)` : null
  } catch {
    return null
  }
}
