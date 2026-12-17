import { raceGroups, raceQueue, rankStreams, type QualityChoice } from '../catalog/autoPick'
import type { TitlePick } from '../catalog/MetaDetails'
import { isForeignDual, parseStreams, type CatalogStream, type StreamTarget } from '../catalog/streams'
import { fetchSwarmHealth } from '../catalog/swarmHealth'
import type { MetaDetail, MetaVideo } from '../catalog/tmdb'
import { RACE_LISTING_MS, RACE_SIZE, raceOpen } from '../pages/raceOpen'
import { manifest, streams as builtinStreams } from '../plugins/builtin-source.js'
import { pageFetch } from '../plugins/spawn'
import { rememberStart } from '../recents'
import { leaveRoom } from '../remoteTorrent'
import { createRoomAndUploadTorrent } from '../upload'
import { readTvSettings } from './settings'

export type StartStage = 'search' | 'connect' | 'retry' | 'open'

/**
 * O plugin de fontes roda aqui mesmo, na pagina: o navegador da TV (Chromium
 * 76) nao abre workers de modulo. Ele so enxerga a rede por `api.fetch`, que
 * passa pelo mesmo salto do servidor (`/api/plugins/fetch`) do site.
 */
async function sourcesFor(target: StreamTarget, signal: AbortSignal): Promise<CatalogStream[]> {
  const api = {
    async fetch(url: string) {
      const reply = await pageFetch(new URL(url), signal)
      return {
        ok: reply.ok,
        status: reply.status,
        url: reply.finalUrl,
        text: () => Promise.resolve(reply.text),
        json: () => Promise.resolve(JSON.parse(reply.text) as unknown),
      }
    },
  }
  const raw = await builtinStreams(target, api)
  const id = (manifest as { id?: string }).id ?? 'builtin'
  return parseStreams({ streams: raw }, id, 'juntos-br')
}

/**
 * Cache das fontes por titulo/episodio. A busca nos ~20 provedores leva de 5
 * a 12 segundos; repetida (voltar ao mesmo titulo, proximo episodio ja
 * buscado de antemao) sai na hora. Fica na memoria e na sessao da TV.
 */
const SOURCES_TTL_MS = 20 * 60_000
const sourcesCache = new Map<string, { at: number; streams: Promise<CatalogStream[]> }>()
const cacheKey = (target: StreamTarget) => `${target.type}:${target.id}:${target.season ?? ''}:${target.episode ?? ''}`

function cachedSources(target: StreamTarget, signal?: AbortSignal): Promise<CatalogStream[]> {
  const key = cacheKey(target)
  const hit = sourcesCache.get(key)
  if (hit && Date.now() - hit.at < SOURCES_TTL_MS) return hit.streams
  try {
    const stored = JSON.parse(sessionStorage.getItem(`ss.tv.src2.${key}`) ?? 'null') as { at: number; streams: CatalogStream[] } | null
    if (stored && Date.now() - stored.at < SOURCES_TTL_MS && stored.streams.length > 0) {
      const streams = Promise.resolve(stored.streams)
      sourcesCache.set(key, { at: stored.at, streams })
      return streams
    }
  } catch {}
  // A busca antecipada nao pode morrer com o cancelamento de quem pediu.
  const streams = sourcesFor(target, new AbortController().signal).then((found) => {
    if (found.length === 0) { sourcesCache.delete(key); return found }
    try { sessionStorage.setItem(`ss.tv.src2.${key}`, JSON.stringify({ at: Date.now(), streams: found })) } catch {}
    return found
  }, (error: unknown) => { sourcesCache.delete(key); throw error })
  sourcesCache.set(key, { at: Date.now(), streams })
  void signal
  return streams
}

export function targetFor(detail: MetaDetail, video?: Pick<MetaVideo, 'season' | 'episode'>): StreamTarget {
  const imdb = detail.imdbId ?? detail.id
  return video
    ? { type: 'series', id: imdb, season: video.season, episode: video.episode }
    : { type: detail.type, id: imdb }
}

/** Busca as fontes antes do clique (a pessoa ainda esta lendo a sinopse). */
export function prefetchSources(detail: MetaDetail, video?: Pick<MetaVideo, 'season' | 'episode'>): void {
  if (detail.type === 'series' && !video) return
  void cachedSources(targetFor(detail, video)).catch(() => undefined)
}

export function episodeName(name: string, video?: Pick<MetaVideo, 'season' | 'episode'>): string {
  if (!video) return name
  return `${name} S${String(video.season).padStart(2, '0')}E${String(video.episode).padStart(2, '0')}`
}

const ROOMS_KEY = 'ss.tv.rooms'
const FALSE_DUBS_KEY = 'ss.tv.falseDubs'

/** Fontes que diziam ser dubladas e tocaram sem portugues: lembradas nesta TV. */
export function falseDubs(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(FALSE_DUBS_KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((hash): hash is string => typeof hash === 'string') : []
  } catch {
    return []
  }
}

export function rememberFalseDub(infoHash: string) {
  if (infoHash === '') return
  try {
    localStorage.setItem(FALSE_DUBS_KEY, JSON.stringify([infoHash, ...falseDubs().filter((hash) => hash !== infoHash)].slice(0, 300)))
  } catch {}
}

/** As salas que esta TV abriu: ao comecar outro titulo, todas sao liberadas. */
function rememberTvRoom(roomId: string) {
  try {
    const list = JSON.parse(localStorage.getItem(ROOMS_KEY) ?? '[]') as string[]
    localStorage.setItem(ROOMS_KEY, JSON.stringify([roomId, ...list.filter((id) => id !== roomId)].slice(0, 5)))
  } catch {}
}

/**
 * Libera no servidor o que a TV abriu antes. Rede de seguranca: se o aviso de
 * saida do player se perdeu (TV desligada no meio, app fechado pelo Home), o
 * PC seguiria preparando o titulo antigo e o novo disputaria a mesma rede.
 */
export function releaseTvRooms() {
  try {
    const list = JSON.parse(localStorage.getItem(ROOMS_KEY) ?? '[]') as string[]
    for (const id of list) leaveRoom(id)
    localStorage.setItem(ROOMS_KEY, '[]')
  } catch {}
}

export class NoSourcesError extends Error {
  constructor() { super('no sources'); this.name = 'NoSourcesError' }
}

/**
 * O mesmo caminho do modo basico do site: fontes do plugin, saude dos enxames,
 * ranking, fila de disputa e turmas de 3 abertas juntas. Devolve a sala.
 */
export async function startTitle(
  detail: MetaDetail,
  video: MetaVideo | undefined,
  signal: AbortSignal,
  onStage: (stage: StartStage, info?: string) => void,
  resumeAtMs = 0,
  preferred?: TitlePick,
  /** Fontes que ja falharam nesta tentativa de assistir: ficam de fora. */
  avoid: readonly string[] = [],
  /** No lugar da qualidade das configuracoes (troca por uma versao mais leve). */
  qualityOverride?: QualityChoice,
): Promise<{ roomId: string; badges: string[]; infoHash: string; resolution: string }> {
  const target = targetFor(detail, video)
  releaseTvRooms()
  const settings = readTvSettings()
  const quality = qualityOverride ?? settings.quality
  const toPick = (stream: CatalogStream): TitlePick => ({
    stream,
    target,
    displayName: episodeName(detail.name, video),
    metaName: detail.name,
    poster: detail.poster,
    catalog: { id: detail.id, type: detail.type, background: detail.background },
  })

  let opened: Awaited<ReturnType<typeof raceOpen>>['opened'] | null = null
  let used: TitlePick | null = null
  let lastError: unknown = null

  // Continuar: a MESMA versao de antes primeiro. Outra release do mesmo
  // episodio tem outro corte (abertura, creditos, ritmo): so a mesma volta no
  // quadro exato. E o worker costuma ainda ter os pedacos dela no disco.
  // Menos quando ela foi guardada como dublada por engano (dual hindi/ingles).
  // Quem quer dublado nao recebe de novo a falsa dublagem ja vista.
  const skip = settings.language === 'dubbed' ? [...avoid, ...falseDubs()] : avoid
  const avoided = (stream: CatalogStream) => stream.location.kind === 'torrent' && skip.includes(stream.location.infoHash.toLowerCase())
  const same = preferred && preferred.stream.location.kind === 'torrent' && !avoided(preferred.stream)
    && !(settings.language === 'dubbed' && wronglyDubbed(preferred.stream))
    && preferred.target.season === target.season && preferred.target.episode === target.episode
  if (same && preferred) {
    onStage('connect', `A mesma versão de antes · ${describe(preferred.stream)}`)
    try {
      const won = await raceOpen([{ ...preferred, target }], signal, 25_000, () => undefined)
      opened = won.opened
      used = won.pick
    } catch (error) {
      lastError = error
      if (signal.aborted) throw error
    }
  }

  if (!opened) {
    onStage('search')
    const found = await cachedSources(target, signal)
    if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
    const live = await fetchSwarmHealth(found, signal).catch(() => undefined)
    const ranked = rankStreams(found, quality, settings.language, true, live)
    const queue = raceQueue(ranked, live).filter((stream) => stream.location.kind === 'torrent' && !avoided(stream))
    if (queue.length === 0) throw new NoSourcesError()

    // O idioma e a qualidade das configuracoes disputam antes dos outros.
    const groups = raceGroups(queue, quality, settings.language, RACE_SIZE, live)

    let round = 0
    for (const group of groups) {
      const lastGroup = group === groups[groups.length - 1]
      const picks = group.slice(0, 9).map(toPick)
      for (let start = 0; start < picks.length && !opened; start += RACE_SIZE) {
        const batch = picks.slice(start, start + RACE_SIZE)
        onStage(round > 0 ? 'retry' : 'connect', batch.map((pick) => describe(pick.stream)).join('  ·  '))
        round += 1
        try {
          const won = await raceOpen(batch, signal, lastGroup && batch.length === 1 && start + RACE_SIZE >= picks.length ? undefined : RACE_LISTING_MS, () => undefined)
          opened = won.opened
          used = won.pick
        } catch (error) {
          lastError = error
          if (signal.aborted) throw error
        }
      }
      if (opened) break
    }
  }
  if (!opened || !used) throw lastError ?? new NoSourcesError()
  // Ate aqui a tela mostrava todas as que disputavam; agora, so a que abriu.
  onStage('open', describe(used.stream))
  let room
  try {
    room = await createRoomAndUploadTorrent(opened, '')
  } catch (error) {
    opened.session.destroy()
    throw error
  }
  rememberStart(room.roomID, used, resumeAtMs)
  rememberTvRoom(room.roomID)
  const infoHash = used.stream.location.kind === 'torrent' ? used.stream.location.infoHash.toLowerCase() : ''
  return { roomId: room.roomID, badges: badgesFor(used.stream), infoHash, resolution: used.stream.resolution }
}

/** Marcada como dublada so por dizer "dual", antes de isForeignDual existir. */
function wronglyDubbed(stream: CatalogStream): boolean {
  const fileName = stream.location.kind === 'torrent' ? stream.location.fileName : ''
  // Guardada antes de o nome ser entendido ("Dual-Lat" era espanhol), a
  // versao pode vir marcada como brasileira junto com a bandeira de verdade.
  // O 🇧🇷 pode ter sido posto aqui mesmo; as outras bandeiras sao da fonte.
  const flags = stream.languages.filter((flag) => flag !== '🇧🇷')
  return stream.languages.includes('🇧🇷') && isForeignDual(`${stream.label} ${fileName}`, flags)
}

/** Uma fonte em poucas palavras, para a tela de abertura. */
function describe(stream: CatalogStream): string {
  return badgesFor(stream).join(' ')
}

/** O que a fonte escolhida e, em selos curtos para o player. */
export function badgesFor(stream: CatalogStream): string[] {
  const out: string[] = []
  const res: Record<string, string> = { '2160p': '4K', '1080p': 'Full HD', '720p': 'HD' }
  if (res[stream.resolution]) out.push(res[stream.resolution])
  if (/\bhdr|dolby.?vision|\bdv\b/i.test(stream.label)) out.push('HDR')
  out.push(stream.languages.includes('🇧🇷') ? (stream.languages.length > 1 || /dual/i.test(stream.label) ? 'Dublado · Dual' : 'Dublado') : 'Áudio original')
  return out
}
