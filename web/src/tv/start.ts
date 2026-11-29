import { raceQueue, rankStreams } from '../catalog/autoPick'
import type { TitlePick } from '../catalog/MetaDetails'
import { parseStreams, type CatalogStream, type StreamTarget } from '../catalog/streams'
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

export function episodeName(name: string, video?: Pick<MetaVideo, 'season' | 'episode'>): string {
  if (!video) return name
  return `${name} S${String(video.season).padStart(2, '0')}E${String(video.episode).padStart(2, '0')}`
}

const ROOMS_KEY = 'ss.tv.rooms'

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
  onStage: (stage: StartStage) => void,
  resumeAtMs = 0,
): Promise<{ roomId: string; badges: string[] }> {
  const imdb = detail.imdbId ?? detail.id
  const target: StreamTarget = video
    ? { type: 'series', id: imdb, season: video.season, episode: video.episode }
    : { type: detail.type, id: imdb }
  releaseTvRooms()
  onStage('search')
  const found = await sourcesFor(target, signal)
  if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
  const live = await fetchSwarmHealth(found, signal).catch(() => undefined)
  const settings = readTvSettings()
  const ranked = rankStreams(found, settings.quality, settings.language, true, live)
  const queue = raceQueue(ranked, live).filter((stream) => stream.location.kind === 'torrent')
  if (queue.length === 0) throw new NoSourcesError()

  // Dublado escolhido nas configuracoes: so fontes com audio em portugues
  // disputam primeiro. Antes elas entravam na mesma turma das outras e
  // ganhava quem respondesse antes - um 4K em ingles, por exemplo.
  const isPt = (stream: CatalogStream) => stream.languages.includes('🇧🇷')
  const groups = settings.language === 'dubbed'
    ? [queue.filter(isPt), queue.filter((stream) => !isPt(stream))]
    : settings.language === 'original'
      ? [queue.filter((stream) => !isPt(stream)), queue.filter(isPt)]
      : [queue]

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
  let round = 0
  for (const group of groups) {
    const picks = group.slice(0, 9).map(toPick)
    for (let start = 0; start < picks.length && !opened; start += RACE_SIZE) {
      if (round > 0) onStage('retry')
      round += 1
      const batch = picks.slice(start, start + RACE_SIZE)
      try {
        const won = await raceOpen(batch, signal, batch.length === 1 && start + RACE_SIZE >= picks.length ? undefined : RACE_LISTING_MS, () => onStage('connect'))
        opened = won.opened
        used = won.pick
      } catch (error) {
        lastError = error
        if (signal.aborted) throw error
      }
    }
    if (opened) break
  }
  if (!opened || !used) throw lastError ?? new NoSourcesError()
  onStage('open')
  let room
  try {
    room = await createRoomAndUploadTorrent(opened, '')
  } catch (error) {
    opened.session.destroy()
    throw error
  }
  rememberStart(room.roomID, used, resumeAtMs)
  rememberTvRoom(room.roomID)
  return { roomId: room.roomID, badges: badgesFor(used.stream) }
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
