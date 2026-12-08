import type { MetaType } from './tmdb'

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'wss://tracker.openwebtorrent.com',
]

export type StreamResolution = '2160p' | '1080p' | '720p' | 'sd'

export type StreamLocation =
  | { kind: 'torrent'; infoHash: string; fileIdx: number | null; fileName: string; trackers: string[] }
  | { kind: 'url'; url: string }

export interface CatalogStream {
  quality: string
  resolution: StreamResolution
  label: string
  seeders: number | null
  size: string
  source: string
  languages: string[]
  location: StreamLocation
  pluginId: string
  pluginName: string
}

export interface StreamTarget {
  type: MetaType
  /** Always the IMDb id when the catalog knows one: that is what stream sources answer to. */
  id: string
  season?: number
  episode?: number
}

/**
 * Os trackers que o próprio addon indica para AQUELE torrent.
 *
 * A convenção é uma lista `sources` com entradas `tracker:<url>` e `dht:<hash>`.
 * Descartá-las e confiar só na lista genérica acima é pedir peers no lugar
 * errado: um torrent anunciado num tracker brasileiro não aparece em nenhum
 * dos públicos, e o enxame some mesmo com dezenas de seeds do outro lado.
 *
 * Vem de um addon, ou seja, de fora: só esquemas de tracker, tamanho limitado
 * e quantidade limitada.
 */
// Dezesseis, e não mais: o servidor corta a lista em vinte, e os quatro
// genéricos acima precisam caber depois destes. Só os esquemas que o servidor
// aceita — ele descarta ws e wss, que não servem para o worker de qualquer
// forma, e gastá-los aqui seria gastar vaga à toa.
const MAX_ADDON_TRACKERS = 16
const MAX_TRACKER_LENGTH = 300
const TRACKER_SCHEMES = new Set(['udp:', 'http:', 'https:'])

function readTrackers(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const found: string[] = []
  for (const entry of value) {
    if (found.length >= MAX_ADDON_TRACKERS) break
    if (typeof entry !== 'string' || entry.length > MAX_TRACKER_LENGTH) continue
    if (!entry.startsWith('tracker:')) continue
    const raw = entry.slice('tracker:'.length).trim()
    try {
      const url = new URL(raw)
      if (!TRACKER_SCHEMES.has(url.protocol)) continue
      if (!found.includes(url.href)) found.push(url.href)
    } catch { }
  }
  return found
}

const FLAG_PATTERN = /\p{Regional_Indicator}\p{Regional_Indicator}/gu
const FLAG_TEST = /\p{Regional_Indicator}\p{Regional_Indicator}/u
const PT_BR_MARKERS = /dublado|dublagem|(?:^|[^a-zà-ú])nacional/i
const DUAL_MARKER = /(?:^|[^a-zà-ú])dual(?:[\s._-]?(?:audio|áudio)|(?![a-zà-ú]))/i
const NAMES_PORTUGUESE = /portugu[eê]s|pt-?br/i
// Só nomes em inglês e siglas: um site brasileiro escreve "Dual Áudio
// (Japonês)", e isso continua valendo como dublado. No fim, quem publica
// releases indianos com "Dual" sozinho (hindi + inglês).
const NAMES_OTHER_DUB = /(?:^|[^a-zà-ú])(?:hindi|hin|tamil|tam|telugu|tel|malayalam|kannada|bengali|punjabi|marathi|urdu|esubs?|italian|ita|french|fre|fra|vff|truefrench|spanish|spa|esp|latino|lat|latam|castellano|german|ger|russian|rus|ukrainian|ukr|polish|turkish|chinese|chi|korean|kor|japanese|jpn|jap|thai|full4movies|hdhub4u|vegamovies|moviesmod|katmoviehd|musafirboy)(?![a-zà-ú])/i
const RELEASE_TAGS_START = /(?:^|[^a-z0-9])(?:(?:19|20)\d\d|\d{3,4}p|s\d\d(?:e\d\d)?)(?![a-z0-9])/i

/**
 * "Dual" sozinho costuma ser português + original nos sites daqui, mas o resto
 * do mundo usa a mesma palavra ("Dual Audio [Hindi + English]"). Se o release
 * diz outros idiomas e nenhum é o português, não é dublado. Só vale o que vem
 * depois do ano ou da resolução: "The Italian Job" é o nome do filme.
 *
 * As bandeiras que a fonte põe também contam: "Dual Audio / 🇪🇸" é espanhol,
 * mesmo com o nome dizendo só "Dual". Inglês é o original e não decide nada.
 */
export function isForeignDual(text: string, flags: readonly string[] = []): boolean {
  if (!DUAL_MARKER.test(text) || PT_BR_MARKERS.test(text) || NAMES_PORTUGUESE.test(text)) return false
  const tags = RELEASE_TAGS_START.exec(text)
  if (NAMES_OTHER_DUB.test(tags ? text.slice(tags.index) : text)) return true
  return !flags.some((flag) => PORTUGUESE_FLAGS.includes(flag)) && flags.some((flag) => !ORIGINAL_FLAGS.includes(flag))
}

const PORTUGUESE_FLAGS = ['🇧🇷', '🇵🇹']
const ORIGINAL_FLAGS = ['🇬🇧', '🇺🇸']

function looksPortuguese(label: string, fileName: string, flags: readonly string[]): boolean {
  if (PT_BR_MARKERS.test(label)) return true
  // O nome do arquivo às vezes diz os idiomas que o título cortou.
  return DUAL_MARKER.test(label) && !isForeignDual(`${label} ${fileName}`, flags)
}

export function parseStreamTitle(title: string, fileName = ''): { label: string; seeders: number | null; size: string; source: string; languages: string[] } {
  const lines = title.split('\n')
  const statsLine = lines.find((line) => line.includes('👤') || line.includes('💾')) ?? ''
  const languageLines = lines.filter((line) => line !== statsLine && FLAG_TEST.test(line))
  const seeders = /👤\s*(\d+)/.exec(statsLine)
  const size = /💾\s*([\d.,]+\s*[KMGT]?B)/.exec(statsLine)
  const source = /⚙️\s*(.+?)\s*$/.exec(statsLine)
  const label = lines.filter((line) => line !== statsLine && !languageLines.includes(line) && line.trim() !== '').join(' ')
  const languages = [...new Set(languageLines.flatMap((line) => line.match(FLAG_PATTERN) ?? []))]
  if (looksPortuguese(label, fileName, languages) && !languages.includes('🇧🇷')) languages.push('🇧🇷')
  return {
    label,
    seeders: seeders ? Number(seeders[1]) : null,
    size: size ? size[1] : '',
    source: source ? source[1] : '',
    languages,
  }
}

export function streamResolution(quality: string, label: string): StreamResolution {
  const haystack = `${quality} ${label}`.toLowerCase()
  if (/\b(2160p|4k)\b/.test(haystack)) return '2160p'
  if (/\b1080p\b/.test(haystack)) return '1080p'
  if (/\b720p\b/.test(haystack)) return '720p'
  return 'sd'
}

/**
 * Where a stream points, or null if nowhere usable. A torrent wins over a url
 * when a stream carries both, and `http:` is refused outright.
 */
function readLocation(stream: Record<string, unknown>): StreamLocation | null {
  if (typeof stream.infoHash === 'string' && /^[0-9a-f]{40}$/i.test(stream.infoHash)) {
    const hints = typeof stream.behaviorHints === 'object' && stream.behaviorHints !== null
      ? stream.behaviorHints as Record<string, unknown>
      : {}
    return {
      kind: 'torrent',
      infoHash: stream.infoHash.toLowerCase(),
      fileIdx: typeof stream.fileIdx === 'number' && Number.isInteger(stream.fileIdx) && stream.fileIdx >= 0
        ? stream.fileIdx
        : null,
      fileName: typeof hints.filename === 'string' ? hints.filename : '',
      trackers: readTrackers(stream.sources),
    }
  }
  if (typeof stream.url === 'string') {
    try {
      const url = new URL(stream.url)
      if (url.protocol === 'https:' && !url.username && !url.password) {
        return { kind: 'url', url: url.href }
      }
    } catch { }
  }
  return null
}

const MAX_STREAMS = 500
const MAX_TITLE = 2_000

export function parseStreams(payload: unknown, pluginId: string, pluginName = ''): CatalogStream[] {
  if (typeof payload !== 'object' || payload === null) return []
  const streams = (payload as { streams?: unknown }).streams
  if (!Array.isArray(streams)) return []
  const result: CatalogStream[] = []
  for (const value of streams) {
    if (result.length >= MAX_STREAMS) break
    if (typeof value !== 'object' || value === null) continue
    const stream = value as Record<string, unknown>
    const location = readLocation(stream)
    if (!location) continue
    const title = typeof stream.title === 'string' ? stream.title.slice(0, MAX_TITLE) : ''
    const parsed = parseStreamTitle(title, location.kind === 'torrent' ? location.fileName : '')
    const named = typeof stream.name === 'string' ? stream.name.split('\n').slice(1).join(' ') || stream.name : ''
    const resolution = streamResolution(named, parsed.label)
    // Sem `name`, o selo saía vazio — uma pastilha laranja sem texto nenhum.
    // A resolução já foi deduzida do título; dizer isso é melhor que nada.
    const quality = named.trim() || (resolution === 'sd' ? '' : resolution)
    result.push({
      quality,
      resolution,
      label: parsed.label,
      seeders: parsed.seeders,
      size: parsed.size,
      source: parsed.source,
      languages: parsed.languages,
      location,
      pluginId,
      pluginName,
    })
  }
  return result
}

export function buildMagnet(location: Extract<StreamLocation, { kind: 'torrent' }>, label: string): string {
  const name = location.fileName || label
  const dn = name ? `&dn=${encodeURIComponent(name)}` : ''
  // Os do addon primeiro: são os que sabem deste torrent. Os genéricos vêm
  // atrás, para o caso de ele também estar num deles.
  const all = [...location.trackers, ...TRACKERS.filter((t) => !location.trackers.includes(t))]
  const trackers = all.map((tracker) => `&tr=${encodeURIComponent(tracker)}`).join('')
  return `magnet:?xt=urn:btih:${location.infoHash}${dn}${trackers}`
}

/** A React key; the plugin is part of it, since two plugins may return one torrent. */
export function streamKey(stream: CatalogStream): string {
  const { location } = stream
  const where = location.kind === 'torrent'
    ? `torrent:${location.infoHash}:${location.fileIdx ?? ''}:${location.fileName}`
    : `url:${location.url}`
  return `${stream.pluginId}:${where}`
}

/** Both kinds open today; the check stays so a new source kind is not listed as playable. */
export function isPlayable(stream: CatalogStream): boolean {
  return stream.location.kind === 'torrent' || stream.location.kind === 'url'
}
