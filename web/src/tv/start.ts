import { raceQueue, rankStreams } from '../catalog/autoPick'
import type { TitlePick } from '../catalog/MetaDetails'
import { parseStreams, type CatalogStream, type StreamTarget } from '../catalog/streams'
import { fetchSwarmHealth } from '../catalog/swarmHealth'
import type { MetaDetail, MetaVideo } from '../catalog/tmdb'
import { RACE_LISTING_MS, RACE_SIZE, raceOpen } from '../pages/raceOpen'
import { manifest, streams as builtinStreams } from '../plugins/builtin-source.js'
import { pageFetch } from '../plugins/spawn'
import { rememberStart } from '../recents'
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
): Promise<string> {
  const imdb = detail.imdbId ?? detail.id
  const target: StreamTarget = video
    ? { type: 'series', id: imdb, season: video.season, episode: video.episode }
    : { type: detail.type, id: imdb }
  onStage('search')
  const found = await sourcesFor(target, signal)
  if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
  const live = await fetchSwarmHealth(found, signal).catch(() => undefined)
  const settings = readTvSettings()
  const ranked = rankStreams(found, settings.quality, settings.language, true, live)
  const queue = raceQueue(ranked, live).filter((stream) => stream.location.kind === 'torrent')
  if (queue.length === 0) throw new NoSourcesError()

  const picks: TitlePick[] = queue.slice(0, 12).map((stream) => ({
    stream,
    target,
    displayName: episodeName(detail.name, video),
    metaName: detail.name,
    poster: detail.poster,
    catalog: { id: detail.id, type: detail.type, background: detail.background },
  }))

  let opened: Awaited<ReturnType<typeof raceOpen>>['opened'] | null = null
  let used = picks[0]
  let lastError: unknown = null
  for (let start = 0; start < picks.length && !opened; start += RACE_SIZE) {
    if (start > 0) onStage('retry')
    const batch = picks.slice(start, start + RACE_SIZE)
    const lastBatch = start + RACE_SIZE >= picks.length
    try {
      const won = await raceOpen(batch, signal, lastBatch && batch.length === 1 ? undefined : RACE_LISTING_MS, () => onStage('connect'))
      opened = won.opened
      used = won.pick
    } catch (error) {
      lastError = error
      if (signal.aborted) throw error
    }
  }
  if (!opened) throw lastError ?? new NoSourcesError()
  onStage('open')
  let room
  try {
    room = await createRoomAndUploadTorrent(opened, '')
  } catch (error) {
    opened.session.destroy()
    throw error
  }
  rememberStart(room.roomID, used, resumeAtMs)
  return room.roomID
}
