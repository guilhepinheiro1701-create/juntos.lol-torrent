/**
 * Torrentio as a juntos.lol source plugin.
 *
 * juntos.lol resolves sources through plugins that run in a hardened Web
 * Worker: no `fetch`, no `navigator`, no `location`, no `eval`, no
 * WebAssembly, and no network except `api.fetch`, which the page performs on
 * the plugin's behalf and only against the hosts this manifest declares.
 *
 * Torrentio speaks the Stremio stream protocol and so does juntos.lol, so the
 * addon's answer is handed back nearly untouched: release names, sizes,
 * seeders and language flags are parsed on the other side, in
 * `web/src/catalog/streams.ts`, where that parsing is tested. What this file
 * adds over a bare one-line proxy is the part the other side cannot do —
 * choosing the upstream, surviving one that is down, and staying inside the
 * budget the runtime gives a resolution.
 *
 * Budget, as enforced by the host (web/src/plugins/runtime.ts): 15 seconds and
 * 32 `api.fetch` calls per resolution, whichever runs out first, after which
 * the worker is killed and this plugin counts as failed for that title. Each
 * hop through the server (internal/httpapi/pluginfetch.go) may itself take up
 * to 10 seconds. Both numbers are why SOURCES are raced against a deadline
 * that expires before the host's does: a partial answer is worth more than a
 * dead worker.
 */

export const manifest = {
  id: 'juntos-torrent-sources',
  name: 'Fontes BR + Torrentio, TPB, TheRARBG, YTS, Nyaa e mais',
  version: '4.9.1',
  // Every host this plugin may ever reach. The page compares the hostname of
  // each request against this list by exact equality, on the URL asked for and
  // again on the URL the answer came from, so a host added to PROVIDERS later
  // must be added here too — and adding one holds the update until whoever
  // installed the plugin approves the new host by name.
  hosts: [
    '94c8cb9f702d-brazuca-torrents.baby-beamup.club',
    'torrentio.strem.fun',
    'torrentio.elfhosted.com',
    'comet.elfhosted.com',
    'comet.feels.legal',
    'mediafusion.elfhosted.com',
    '27a5b2bfe3c0-stremio-brazilian-addon.baby-beamup.club',
    'torrent-indexer.darklyn.org',
    'v3-cinemeta.strem.io',
    'addon.peerflix.mov',
    'stremio-betor.onrender.com',
    'pleiadesstream.duckdns.org',
    'torrentsdb.com',
    'apibay.org',
    'eztvx.to',
    'mediafusionfortheweebs.midnightignite.me',
    'therarbg.com',
    'movies-api.accel.li',
    'torrents-csv.com',
    'bitsearch.eu',
    'solidtorrents.eu',
    'www.limetorrents.fun',
    'bt4gprx.com',
    'www.torrentdownloads.pro',
    'nyaa.si',
    'tmdb.elfhosted.com',
  ],
  updateUrl: 'https://github.com/guilhepinheiro1701-create/juntos.lol-torrent',
}

/**
 * Torrentio's options, spelled the way its own configure page spells them and
 * joined into one path segment.
 *
 * `providers` is listed explicitly because the Brazilian trackers — `comando`
 * and `bludv` — are not in Torrentio's default set, and a Brazilian watch
 * party without them is missing most of what it wants. The rest of the list is
 * Torrentio's default, restated so that naming the two does not silently drop
 * the others.
 *
 * A wrong key here does not break the plugin: an upstream that rejects the
 * configured path is asked again without it (see `ask`).
 */
const TORRENTIO_CONFIG = [
  'providers=yts,eztv,rarbg,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,horriblesubs,nyaasi,tokyotosho,anidex,comando,bludv,micoleaodublado',
  'language=portuguese',
  'sort=qualitysize',
  'qualityfilter=scr,cam,unknown',
  'limit=20',
].join('|')

/** Os rastreadores do Torrentio fora de TORRENTIO_CONFIG: o resto do mundo. */
const TORRENTIO_WORLD_CONFIG = [
  'providers=rutor,rutracker,torrent9,ilcorsaronero,mejortorrent,wolfmax4k,cinecalidad,besttorrents',
  'language=portuguese',
  'sort=qualitysize',
  'qualityfilter=scr,cam,unknown',
  'limit=20',
].join('|')

/** Uma busca de dublados num site de busca por texto (`how`: 'pt', 'dual', 'dublado'). */
function dubbedSearch(site, how, adapt, text, build) {
  return {
    name: `${site} · ${DUBBED_LABELS[how] ?? how}`,
    needsTitle: true,
    search: true,
    dubbed: true,
    text,
    adapt,
    mirrors: [{ url: (ctx) => { const q = dubbedQuery(ctx, how); return q === null ? null : build(encodeURIComponent(q)) } }],
  }
}

/** A URL de busca com o texto ja codificado, ou null sem titulo. */
const withQuery = (ctx, build) => {
  const q = searchText(ctx)
  return q === null ? null : build(encodeURIComponent(q))
}

/**
 * base64url, because the worker scope keeps `btoa` and this is the whole of
 * what an addon that wants JSON in a path segment needs: no padding, and the
 * two characters that would otherwise have to be percent-encoded swapped out.
 */
function base64url(value) {
  return btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Comet takes its settings as one path segment: base64url of a JSON object.
 * Plain base64 of plain JSON, not a signed or encrypted blob, so the plugin
 * builds it here instead of asking anyone to paste one.
 *
 * `debridService: 'torrent'` is Comet's direct-torrent mode: no debrid account,
 * and the answer is magnets rather than links into someone's cache — which is
 * the only shape juntos.lol can open anyway. `{}` (which encodes to `e30`)
 * also works and is the thing to try if a Comet version ever rejects this.
 */
const COMET_CONFIG = base64url({ debridService: 'torrent' })

/**
 * MediaFusion is the one this plugin cannot configure for you, and it is worth
 * saying why rather than leaving a long opaque string looking unexplained.
 *
 * Its settings travel either as an HTTP header (`encoded_user_data`) or as a
 * path segment. The header is out of reach: `api.fetch` takes a URL and
 * nothing else — no headers, no method, no body — because every request is
 * performed by the juntos.lol server on the plugin's behalf. And the path
 * segment is **encrypted with the instance's own SECRET_KEY** (AES-256), so it
 * cannot be constructed from outside: only that instance can mint one.
 *
 * So the one below was minted at https://mediafusion.elfhosted.com/configure
 * and pasted in. It carries catalogue, quality and language preferences and no
 * debrid account — which is the only reason it can live in a public file.
 * **A config generated with a debrid service selected carries that account's
 * API token inside it, and must never be committed here.** This repository has
 * to stay public for juntos.lol to install the plugin from it, so anything in
 * this file is published.
 *
 * Empty is also valid, and means asking anonymously. Either way the bare path
 * stays as the fallback, so a segment this instance stops accepting costs a
 * request rather than the provider.
 */
const MEDIAFUSION_CONFIG = 'D-3-608kLJEnktYCZcSiuvZIMiNNDrOYf7BWbYrM5LzlyqZYMVQ1ngmr9_3rF2aozyN7JmYyPiw2H33J11vWp2v8w6bkrW6f9l9kGIhpLm31fPwae3uqILuQApT0xToo4fGQAKu8p23hqjSz8t5dsT5X_jERG0fvOcOQGRW0WhrqjP2k7YLgs06SPDDTiBMRrJbzRNeP8u7k1yhMMyc4St1H_6WuupMh3eN98b-E2ngSGSqaPIEmE9647ibejzxV7PxXavlfDK5qstRE6G9PUk9GIee9FAJ-7HhOwaUhLJUliuTnqCTYaSXrNjrOQgG-gIockR9QV_nyYwoejbt3c8gmnCfDPonfqfKd9qYjZc9y4bxpqGkGpAJQz9zt1Qn15lamIlfwXFf1enLJQdaTQgexi9YHa6YoxQYZa3V2KljMhiBSsybcG1W70yXCwq6K6kVlzHYaR11GJcMsPi8zTlBNRWs2sKtVcBvazFiM1tThfbFLVVPlB9SX9PXbYT8xf3ZQNA0Fr3Ck2pTvvpD3v48hXf0r2Fz0fM4gThfCGrczELFitFCs1SU-N-hGriflKt8LRNVxYS2lb-ECs7oJNdbgFySGCUvhnSDzeSEtVKivgSWru1wki6oR90sWGOHwvGmQuLUC0mluI-DeMdNHYLROUJc_ZcG7pfjmMHlV-k5__beEVGqDCetHOdaIBvPQDAABm0_0_EPDgTnQqFAZ-L4vdvGV2AFIIq86rF_zE2xgZeXtPBTK6BkhvyTE9BVg2Vv_EZ9M3E55hCkADHLXDNcFqQ9jJ91pQKLFApPk75eJhIzvnQhZLnTnXVVq97ZSFZYemCa95OgzO-W4CorrB5DXVXgIWivkcOaFxLzDExDdVZVvfP_dZKt1PpmcUSpJQAMLkloTsA0Ok-u01MoDJhS-SZ_l0EjfcPYAwXk3RFylkn3wi5RH5l1nqtcFCLy-sxVftAWYqqCu9tZRJtlm-VDzSs-PRjBWtqeZhI9HkuSR2bt_JBnS6rhsY_CBYfycJp7kUuqGJdkLTC00MIxggxUg'

/**
 * felipemarinho97/torrent-indexer: a Go service that scrapes the Brazilian
 * release sites directly — bludv, comando, rede-torrent, vaca-torrent,
 * starck-filmes and torrent-dos-filmes — and serves the result as JSON. It is not a Stremio addon, so it needs a URL of
 * its own and an adapter on the way back.
 *
 * This is the author's public test instance. Point it at your own
 * (`docker compose up` on that repository) and you get its cache, its speed,
 * and no dependency on someone else's free server.
 */
const INDEXER_BASE = 'https://torrent-indexer.darklyn.org'

/** Where a title comes from, since the app hands a plugin an IMDb id and nothing else. */
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io'
/** O addon TMDB que o catalogo do site ja usa, pedindo o nome em portugues. */
const TMDB_PT_BASE = `https://tmdb.elfhosted.com/${encodeURIComponent(JSON.stringify({ language: 'pt-BR' }))}`

/**
 * The indexer searches by text, so the IMDb id has to become a title first.
 * One request, made once, before the providers that need it fan out.
 */
async function lookupTitle(api, type, imdbId) {
  const response = await api.fetch(`${CINEMETA_BASE}/meta/${type}/${imdbId}.json`)
  if (!response.ok) return null
  try {
    const meta = (await response.json())?.meta
    const name = typeof meta?.name === 'string' ? meta.name : ''
    return name === '' ? null : name
  } catch {
    return null
  }
}

/**
 * O nome em portugues ("Demolidor: Renascido", "Agatha Desde Sempre"): e com
 * ele que os grupos brasileiros batizam os releases dublados.
 */
async function lookupTitlePt(api, type, imdbId) {
  const response = await api.fetch(`${TMDB_PT_BASE}/meta/${type}/${imdbId}.json`)
  if (!response.ok) return null
  try {
    const name = (await response.json())?.meta?.name
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
  } catch {
    return null
  }
}

const FLAGS = [
  [/portugu|pt-?br|dublado|nacional/i, '🇧🇷'],
  [/ingl|english/i, '🇺🇸'],
  [/espanhol|spanish/i, '🇪🇸'],
  [/japon|japanese/i, '🇯🇵'],
]

/**
 * One indexer result in the shape juntos.lol reads.
 *
 * `info_hash` is preferred when it is there; otherwise the magnet goes into
 * `url` and `normalize()` pulls the hash out of it later. Seeders, size and
 * the site name are written as the `👤 💾 ⚙️` markers because that is the only
 * place `parseStreamTitle` looks, and the audio tags become flag emojis on a
 * line of their own, which is how it finds languages.
 */
function fromIndexer(raw, site) {
  if (typeof raw !== 'object' || raw === null) return null
  const hash = typeof raw.info_hash === 'string' ? raw.info_hash : ''
  const magnet = typeof raw.magnet_link === 'string' ? raw.magnet_link : ''
  if (!/^[0-9a-f]{40}$/i.test(hash) && magnet === '') return null

  const label = [raw.title, raw.original_title].find((v) => typeof v === 'string' && v !== '') ?? 'sem título'
  const stats = []
  if (Number.isFinite(raw.seed_count)) stats.push(`👤 ${Math.trunc(raw.seed_count)}`)
  if (typeof raw.size === 'string' && raw.size !== '') stats.push(`💾 ${raw.size}`)
  stats.push(`⚙️ ${site}`)

  const audio = Array.isArray(raw.audio) ? raw.audio.map(String).join(' ') : ''
  const flags = FLAGS.filter(([pattern]) => pattern.test(audio)).map(([, flag]) => flag)

  const stream = {
    name: `Indexer\n${site}`,
    title: [label, stats.join(' '), flags.join(' / ')].filter((line) => line !== '').join('\n'),
  }
  return /^[0-9a-f]{40}$/i.test(hash) ? { ...stream, infoHash: hash.toLowerCase() } : { ...stream, url: magnet }
}

/** Uma linha do apibay: `[{name, info_hash, seeders, size}]`; sem resultado vem id "0". */
export function fromPirateBay(raw) {
  if (typeof raw !== 'object' || raw === null || raw.id === '0') return null
  const hash = typeof raw.info_hash === 'string' ? raw.info_hash : ''
  if (!/^[0-9a-f]{40}$/i.test(hash)) return null
  const seeds = Number(raw.seeders)
  const bytes = Number(raw.size)
  const stats = []
  if (Number.isFinite(seeds)) stats.push(`👤 ${Math.trunc(seeds)}`)
  if (Number.isFinite(bytes) && bytes > 0) stats.push(`💾 ${humanSize(bytes)}`)
  stats.push('⚙️ The Pirate Bay')
  const name = String(raw.name ?? 'sem título')
  return { name: 'TPB', title: `${name}\n${stats.join(' ')}`, infoHash: hash.toLowerCase(), behaviorHints: { filename: name } }
}

/** A resposta inteira do apibay (um array de linhas). */
export const fromPirateBayList = (body) => (Array.isArray(body) ? body.map(fromPirateBay).filter((s) => s !== null) : null)

/** Uma linha do EZTV, so se for o episodio pedido (ele manda a serie inteira). */
export function fromEztv(raw, ctx) {
  if (typeof raw !== 'object' || raw === null) return null
  const hash = typeof raw.hash === 'string' ? raw.hash : ''
  if (!/^[0-9a-f]{40}$/i.test(hash)) return null
  const [, s, e] = String(ctx?.id ?? '').split(':').map(Number)
  if (Number(raw.season) !== s || Number(raw.episode) !== e) return null
  const bytes = Number(raw.size_bytes)
  const stats = [`👤 ${Math.trunc(Number(raw.seeds) || 0)}`]
  if (Number.isFinite(bytes) && bytes > 0) stats.push(`💾 ${humanSize(bytes)}`)
  stats.push('⚙️ EZTV')
  const name = String(raw.filename || raw.title || 'sem título')
  return { name: 'EZTV', title: `${name}\n${stats.join(' ')}`, infoHash: hash.toLowerCase() }
}

/** O que se digita na busca de um site: o titulo, e na serie o SxxEyy junto. */
export function searchText(ctx) {
  if (ctx.title === '') return null
  if (ctx.type !== 'series') return ctx.title
  const [, s, e] = String(ctx.id).split(':').map(Number)
  if (!Number.isFinite(s) || !Number.isFinite(e)) return ctx.title
  return `${ctx.title} S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`
}

const words = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/['’]/g, '').split(/[^a-z0-9]+/).filter((word) => word !== '')

const OTHER_DUB = /\b(lat(ino|am)?|hindi|tamil|telugu|spa(nish)?|esp(anol)?|castellano|ita(liano)?|fre(nch)?|vff|truefrench|rus(sian)?|kor(ean)?|ger(man)?|tur(kish)?|ukr|esubs?|msubs|cr|full4movies|hdhub4u|vegamovies|moviesmod|katmoviehd|musafirboy|toonshub|varyg|kitsune|erai[ -]raws)\b/i

/** O release diz que tem audio em portugues? */
export function looksDubbed(raw) {
  const name = String(raw?.behaviorHints?.filename ?? raw?.title ?? '').split('\n')[0]
  if (/dublad|nacional|pt[-._ ]?br|portugu|\bpor\b/i.test(name)) return true
  return /\bdual\b/i.test(name.replace(/[._]/g, ' ')) && !OTHER_DUB.test(name.replace(/[._-]/g, ' '))
}

/** O nome em portugues e outro (senao a busca em portugues repetiria a em ingles). */
export function ptDiffers(ctx) {
  return ctx.titlePt !== '' && words(ctx.titlePt).join(' ') !== words(ctx.title).join(' ')
}

/**
 * O texto de uma busca de dublados: `pt` usa o nome em portugues (null quando e
 * igual ao ingles); senao o nome em ingles com um termo como "dual" no fim.
 */
export function dubbedQuery(ctx, how) {
  if (how === 'pt') return ptDiffers(ctx) ? searchText({ ...ctx, title: ctx.titlePt }) : null
  // So o nome em portugues, sem episodio: os sites que nao acham "S01E01"
  // num pacote "S01E01-02" ou "1ª Temporada" acham pelo nome.
  if (how === 'pt-title') return ptDiffers(ctx) ? ctx.titlePt : null
  if (ctx.title === '') return null
  // O nome com o termo e sem episodio: a serie inteira (o filtro de episodio
  // fica com o pedido e com os pacotes da temporada certa).
  if (how === 'title-dual' || how === 'title-dublado') return `${ctx.title} ${how.slice(6)}`
  if (how === 'season-dual') {
    const season = Number(String(ctx.id).split(':')[1])
    return ctx.type === 'series' && Number.isFinite(season) ? `${ctx.title} S${String(season).padStart(2, '0')} dual` : null
  }
  const base = searchText(ctx)
  return base === null ? null : `${base} ${how}`
}

const DUBBED_LABELS = {
  pt: 'Nome BR', 'pt-title': 'Nome BR', dual: 'Dual', dublado: 'Dublado',
  'title-dual': 'Dual', 'title-dublado': 'Dublado', 'season-dual': 'Temporada Dual',
}

/** O nome do release tem todas as palavras do titulo? Sem titulo, nao ha como julgar. */
export function titleFits(raw, title) {
  const wanted = words(title ?? '')
  if (wanted.length === 0) return true
  const name = String(raw?.behaviorHints?.filename ?? raw?.title ?? '').split('\n')[0]
  const have = new Set(words(name))
  return wanted.every((word) => have.has(word))
}

/** Um release achado por hash, no formato que o app le, com o site na linha do ⚙️. */
export function release(source, name, hash, seeds, bytes) {
  let hex = String(hash ?? '').trim()
  if (/^[a-z2-7]{32}$/i.test(hex)) hex = base32ToHex(hex)
  if (!/^[0-9a-f]{40}$/i.test(hex)) return null
  const label = String(name ?? '').trim() || 'sem título'
  const stats = []
  if (Number.isFinite(Number(seeds)) && seeds !== null && seeds !== '') stats.push(`👤 ${Math.trunc(Number(seeds))}`)
  if (Number.isFinite(Number(bytes)) && Number(bytes) > 0) stats.push(`💾 ${humanSize(Number(bytes))}`)
  stats.push(`⚙️ ${source}`)
  return { name: source, title: `${label}\n${stats.join(' ')}`, infoHash: hex.toLowerCase(), behaviorHints: { filename: label } }
}

/** Magnets antigos trazem o hash em base32 (32 letras); o app quer os 40 hex. */
function base32ToHex(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const char of text.toUpperCase()) bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  let hex = ''
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex
}

const hashFromMagnet = (magnet) => /btih:([0-9a-z]{32,40})/i.exec(String(magnet ?? ''))?.[1] ?? ''

/** "1.4 GiB" / "700 MB" em bytes (o Nyaa escreve assim). */
function parseSize(text) {
  const m = /([\d.]+)\s*([KMGT]?)i?B/i.exec(String(text ?? ''))
  if (!m) return 0
  return Number(m[1]) * 1024 ** ' KMGT'.indexOf(m[2].toUpperCase() || ' ')
}

function decodeXml(text) {
  return String(text)
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

/**
 * Os `<item>` de um feed RSS, cada um como `{tag: texto}`, e o `url` do
 * `<enclosure>` em `enclosure`. O worker nao tem DOMParser; para estes feeds,
 * planos e de um nivel so, uma expressao basta.
 */
export function rssItems(text) {
  const items = []
  for (const [, body] of String(text).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = {}
    for (const m of body.matchAll(/<([\w:]+)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) item[m[1]] = decodeXml(m[2])
    const enclosure = /<enclosure\s[^>]*url="([^"]+)"/.exec(body)
    if (enclosure) item.enclosure = decodeXml(enclosure[1])
    items.push(item)
  }
  return items
}

/** TheRARBG: `{results: [{n, h, se, s, i}]}`; `i` e o IMDb, que filtra a busca por texto. */
export function fromTheRarbg(body, ctx) {
  if (!Array.isArray(body?.results)) return null
  return body.results
    .filter((raw) => !/^tt\d+$/.test(String(raw?.i ?? '')) || raw.i === ctx.imdb)
    .map((raw) => release('TheRARBG', raw?.n, raw?.h, raw?.se, raw?.s))
    .filter((s) => s !== null)
}

/** YTS: um filme com `torrents: [{hash, quality, type, video_codec, seeds, size_bytes}]`. */
export function fromYts(body, ctx) {
  const movies = Array.isArray(body?.data?.movies) ? body.data.movies : null
  if (movies === null) return body?.status === 'ok' ? [] : null
  const out = []
  for (const movie of movies) {
    if (movie?.imdb_code !== ctx.imdb || !Array.isArray(movie.torrents)) continue
    for (const t of movie.torrents) {
      const name = [movie.title_long ?? movie.title, t.quality, t.type, t.video_codec, t.audio_channels && `${t.audio_channels}ch`, 'YTS']
        .filter(Boolean).join(' ')
      const stream = release('YTS', name, t.hash, t.seeds, t.size_bytes)
      if (stream) out.push(stream)
    }
  }
  return out
}

/** Torrents-CSV: `{torrents: [{infohash, name, seeders, size_bytes}]}`. */
export const fromTorrentsCsv = (body) => (Array.isArray(body?.torrents)
  ? body.torrents.map((raw) => release('Torrents-CSV', raw?.name, raw?.infohash, raw?.seeders, raw?.size_bytes)).filter((s) => s !== null)
  : null)

/** BitSearch / SolidTorrents: `{success, results: [{infohash, title, seeders, size}]}`. */
export const fromBitSearch = (body) => (Array.isArray(body?.results)
  ? body.results.map((raw) => release('BitSearch', raw?.title, raw?.infohash, raw?.seeders, raw?.size)).filter((s) => s !== null)
  : null)

/** LimeTorrents: o hash vem no link do `.torrent` (itorrents), os seeds na descricao. */
export const fromLimeTorrents = (text) => rssItems(text).map((item) => release(
  'LimeTorrents', item.title, /\/torrent\/([0-9a-f]{40})\.torrent/i.exec(item.enclosure ?? '')?.[1],
  /Seeds:\s*(\d+)/i.exec(item.description ?? '')?.[1] ?? null, item.size,
)).filter((s) => s !== null)

/** BT4G: o magnet e o proprio `<link>`. */
export const fromBt4g = (text) => rssItems(text).map((item) => release(
  'BT4G', item.title, hashFromMagnet(item.link), null, parseSize(item.description),
)).filter((s) => s !== null)

/** Torrent Downloads: `<info_hash>`, `<seeders>`, `<size>` em bytes. */
export const fromTorrentDownloads = (text) => rssItems(text).map((item) => release(
  'TorrentDownloads', item.title?.replace(/^[-\s]+/, ''), item.info_hash, item.seeders, item.size,
)).filter((s) => s !== null)

/** Nyaa (anime): `<nyaa:infoHash>`, `<nyaa:seeders>`, `<nyaa:size>` escrito ("1.4 GiB"). */
export const fromNyaa = (text) => rssItems(text).map((item) => release(
  'Nyaa', item.title, item['nyaa:infoHash'], item['nyaa:seeders'], parseSize(item['nyaa:size']),
)).filter((s) => s !== null)

/** The indexer answers `{results, count}`, not `{streams}`. */
const indexerProvider = (site, label) => ({
  name: `Indexer · ${label}`,
  needsTitle: true,
  adapt: (body) => (Array.isArray(body.results)
    ? body.results.map((raw) => fromIndexer(raw, label)).filter((s) => s !== null)
    : null),
  mirrors: [{
    // Searching by title only. The indexer's `imdb=` and `year=` filters drop
    // every entry whose field the scraper could not fill — and it often cannot
    // — so they cost far more recall than the precision they buy.
    url: (ctx) => (ctx.title === ''
      ? null
      : `${INDEXER_BASE}/indexers/${site}?q=${encodeURIComponent(ctx.title)}&limit=20`),
  }],
})

/**
 * Who to ask. Every entry speaks the Stremio stream protocol —
 * `/stream/{type}/{id}.json` — which is what makes this a bridge and not a
 * client of any one addon.
 *
 * `mirrors` and the provider list are asked differently on purpose. Mirrors of
 * one addon hold the same catalogue, so they are tried **in order until one
 * answers**: asking a second would spend a request to produce duplicates.
 * Different addons hold different catalogues, so providers are asked **all at
 * once and merged**: that is the whole reason to have more than one.
 *
 * The order here is the order on screen. juntos.lol filters the list by
 * resolution and by language flag, but it never reorders it — whatever this
 * function returns is what a viewer reads top to bottom.
 */
const PROVIDERS = [
  // First, because dubbed and legendado releases are what a Brazilian watch
  // party is looking for, and the others are a long tail of English ones.
  // Anyone who wants it the other way has the language filter.
  {
    name: 'Brazuca Torrents',
    mirrors: [
      // Brazilian trackers — BaixaFilmes, RedeTorrent, VacaTorrent. The addon
      // takes no options, so there is no configured path to try first.
      { base: 'https://94c8cb9f702d-brazuca-torrents.baby-beamup.club', config: null },
    ],
  },
  {
    // Movies only: the live manifest declares `types: ["movie"]`, so asking it
    // for an episode is a request spent to be told nothing. `types` here is
    // what keeps that from happening.
    name: 'Mico-Leão Dublado',
    types: ['movie'],
    mirrors: [
      { base: 'https://27a5b2bfe3c0-stremio-brazilian-addon.baby-beamup.club', config: null },
    ],
  },
  {
    // Acervo brasileiro (BluDV, Comando...) com muito "Dual Audio", inclusive
    // temporadas inteiras de series que as outras fontes nao trazem. Roda no
    // Render, que dorme sem uso: a primeira busca do dia pode voltar vazia.
    name: 'BeTor',
    mirrors: [
      { base: 'https://stremio-betor.onrender.com', config: null },
    ],
  },
  {
    // So o que tem audio em portugues (`language=pt`): releases DUAL de
    // grupos brasileiros, com trackers e seeds. Forte em filmes.
    name: 'Peerflix PT',
    mirrors: [
      { base: 'https://addon.peerflix.mov', config: 'language=pt' },
    ],
  },
  {
    // O preset brasileiro do proprio Torrentio (comando, bludv, micoleao,
    // portugues primeiro): outra ordenacao e outro limite que o nosso, e acha
    // releases DUAL que a configuracao generica deixa de fora.
    name: 'Torrentio Brazuca',
    mirrors: [
      { base: 'https://torrentio.strem.fun/brazuca', config: null },
    ],
  },
  {
    // Addon brasileiro, dublado e legendado, filmes e series.
    name: 'PleiadesStream',
    mirrors: [
      { base: 'https://pleiadesstream.duckdns.org/addon/torrents', config: null },
    ],
  },
  indexerProvider('bludv', 'BluDV'),
  indexerProvider('comando_torrents', 'Comando'),
  indexerProvider('rede_torrent', 'Rede Torrent'),
  indexerProvider('vaca_torrent', 'Vaca Torrent'),
  indexerProvider('starck-filmes', 'Starck Filmes'),
  indexerProvider('torrent-dos-filmes', 'Torrent dos Filmes'),
  {
    // A busca unificada do indexador: o cache de tudo que ele ja raspou de
    // todos os sites BR, inclusive paginas que o site de hoje nao mostra mais.
    name: 'Indexer · Acervo BR',
    needsTitle: true,
    adapt: (body) => (Array.isArray(body.results)
      ? body.results.map((raw) => fromIndexer(raw, 'Acervo BR')).filter((s) => s !== null)
      : null),
    mirrors: [{
      url: (ctx) => (ctx.title === '' ? null : `${INDEXER_BASE}/search?q=${encodeURIComponent(ctx.title)}&limit=40`),
    }],
  },
  {
    name: 'Torrentio',
    mirrors: [
      { base: 'https://torrentio.strem.fun', config: TORRENTIO_CONFIG },
      // ElfHosted's own deployment of Torrentio, which they run as
      // KnightCrawler: same code and same URL grammar, its own index. It earns
      // its place as the fallback because the main instance refuses datacenter
      // address ranges, and every request from this plugin leaves from the
      // juntos.lol server, which is on one. (The other remedy lives on the
      // server: `PLUGIN_FETCH_PROXY`.)
      { base: 'https://torrentio.elfhosted.com', config: TORRENTIO_CONFIG },
    ],
  },
  {
    // 23 rastreadores (1337x, TPB, YTS, RARBG, Knaben...) num addon so:
    // releases em alta qualidade, inclusive 4K e remux.
    name: 'TorrentsDB',
    mirrors: [
      { base: 'https://torrentsdb.com', config: null },
    ],
  },
  {
    // The Pirate Bay, pela API publica (apibay), buscando direto pelo IMDb.
    name: 'The Pirate Bay',
    textual: true,
    adapt: (body) => (Array.isArray(body) ? body.map(fromPirateBay).filter((s) => s !== null) : null),
    mirrors: [{ url: (ctx) => (/^tt\d+$/.test(ctx.imdb) ? `https://apibay.org/q.php?q=${ctx.imdb}` : null) }],
  },
  {
    // EZTV: o maior acervo de episodios de series, pelo IMDb.
    name: 'EZTV',
    types: ['series'],
    adapt: (body, ctx) => (Array.isArray(body.torrents) ? body.torrents.map((raw) => fromEztv(raw, ctx)).filter((s) => s !== null) : null),
    mirrors: [{ url: (ctx) => (/^tt\d+$/.test(ctx.imdb) ? `https://eztvx.to/api/get-torrents?imdb_id=${ctx.imdb.slice(2)}&limit=100` : null) }],
  },
  {
    name: 'Comet',
    mirrors: [
      // feels.legal primeiro: a ElfHosted desligou buscas sem servico pago e
      // responde com um aviso disfarcado de fonte ("Non-debrid searches
      // disabled"), que aparecia na lista e nunca tocava.
      { base: 'https://comet.feels.legal', config: COMET_CONFIG },
      { base: 'https://comet.elfhosted.com', config: COMET_CONFIG },
    ],
  },
  {
    name: 'MediaFusion',
    mirrors: [
      // `config` empty means the bare path, which is the anonymous mode. See
      // MEDIAFUSION_CONFIG above for why it cannot be filled in from here.
      { base: 'https://mediafusion.elfhosted.com', config: MEDIAFUSION_CONFIG || null },
    ],
  },
  {
    // Os rastreadores do Torrentio que a config principal nao pede: russos
    // (RuTor, RuTracker, com muito remux e 4K), franceses, italianos,
    // espanhois e latinos. Releases multi-audio que muitas vezes trazem PT.
    name: 'Torrentio · Mundo',
    mirrors: [
      { base: 'https://torrentio.strem.fun', config: TORRENTIO_WORLD_CONFIG },
      { base: 'https://torrentio.elfhosted.com', config: TORRENTIO_WORLD_CONFIG },
    ],
  },
  {
    // A instancia de MediaFusion voltada a anime (Nyaa, AnimeTosho, SubsPlease
    // ja indexados), que tambem responde filmes e series comuns.
    name: 'MediaFusion Weebs',
    mirrors: [
      { base: 'https://mediafusionfortheweebs.midnightignite.me', config: null },
    ],
  },
  {
    // TheRARBG: o sucessor do RARBG, com o IMDb em cada release. Filme pelo
    // IMDb; serie pelo titulo + SxxEyy, conferindo o IMDb de volta.
    name: 'TheRARBG',
    textual: true,
    needsTitle: true,
    adapt: fromTheRarbg,
    mirrors: [{
      url: (ctx) => {
        if (!/^tt\d+$/.test(ctx.imdb)) return null
        const keywords = ctx.type === 'series' ? searchText(ctx) : ctx.imdb
        return keywords === null ? null : `https://therarbg.com/get-posts/keywords:${encodeURIComponent(keywords)}/?format=json`
      },
    }],
  },
  {
    // YTS: filmes em 720p/1080p/2160p, leves e bem semeados, pelo IMDb.
    name: 'YTS',
    types: ['movie'],
    adapt: fromYts,
    mirrors: [
      { url: (ctx) => (/^tt\d+$/.test(ctx.imdb) ? `https://movies-api.accel.li/api/v2/list_movies.json?query_term=${ctx.imdb}` : null) },
    ],
  },
  {
    // Torrents-CSV: um banco aberto de milhoes de torrents, por nome.
    name: 'Torrents-CSV',
    needsTitle: true,
    search: true,
    adapt: fromTorrentsCsv,
    mirrors: [{ url: (ctx) => withQuery(ctx, (q) => `https://torrents-csv.com/service/search?q=${q}&size=40`) }],
  },
  {
    // BitSearch (o SolidTorrents e o mesmo acervo, de reserva): busca no DHT.
    name: 'BitSearch',
    needsTitle: true,
    search: true,
    adapt: fromBitSearch,
    mirrors: [
      { url: (ctx) => withQuery(ctx, (q) => `https://bitsearch.eu/api/v1/search?q=${q}&sort=seeders`) },
      { url: (ctx) => withQuery(ctx, (q) => `https://solidtorrents.eu/api/v1/search?q=${q}&sort=seeders`) },
    ],
  },
  {
    name: 'LimeTorrents',
    needsTitle: true,
    search: true,
    text: true,
    adapt: fromLimeTorrents,
    mirrors: [{
      url: (ctx) => {
        const q = searchText(ctx)
        const slug = q === null ? '' : words(q).join('-')
        return slug === '' ? null : `https://www.limetorrents.fun/searchrss/${slug}/`
      },
    }],
  },
  {
    // BT4G: indexa o DHT inteiro, entao acha ate o que nenhum site lista.
    name: 'BT4G',
    needsTitle: true,
    search: true,
    text: true,
    adapt: fromBt4g,
    mirrors: [{ url: (ctx) => withQuery(ctx, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`) }],
  },
  {
    name: 'TorrentDownloads',
    needsTitle: true,
    search: true,
    text: true,
    adapt: fromTorrentDownloads,
    mirrors: [{ url: (ctx) => withQuery(ctx, (q) => `https://www.torrentdownloads.pro/rss.xml?type=search&search=${q}`) }],
  },
  // Buscas so de dublados: os grupos brasileiros (COMANDO, SF, BiOMA, C76...)
  // publicam no DHT com o nome em portugues ou com "DUAL" no nome, e o BT4G e
  // o BitSearch indexam o DHT. Cada uma so devolve o que tem audio em portugues.
  dubbedSearch('BT4G', 'pt', fromBt4g, true, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`),
  dubbedSearch('BT4G', 'dual', fromBt4g, true, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`),
  dubbedSearch('BT4G', 'dublado', fromBt4g, true, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`),
  dubbedSearch('BitSearch', 'pt', fromBitSearch, false, (q) => `https://bitsearch.eu/api/v1/search?q=${q}&sort=seeders`),
  dubbedSearch('BitSearch', 'dual', fromBitSearch, false, (q) => `https://bitsearch.eu/api/v1/search?q=${q}&sort=seeders`),
  dubbedSearch('BitSearch', 'dublado', fromBitSearch, false, (q) => `https://bitsearch.eu/api/v1/search?q=${q}&sort=seeders`),
  dubbedSearch('Torrents-CSV', 'pt', fromTorrentsCsv, false, (q) => `https://torrents-csv.com/service/search?q=${q}&size=40`),
  dubbedSearch('TorrentDownloads', 'pt', fromTorrentDownloads, true, (q) => `https://www.torrentdownloads.pro/rss.xml?type=search&search=${q}`),
  dubbedSearch('TorrentDownloads', 'dual', fromTorrentDownloads, true, (q) => `https://www.torrentdownloads.pro/rss.xml?type=search&search=${q}`),
  // Catalogo Disney+ (animacoes, Star Wars, series): os grupos brasileiros
  // sobem no The Pirate Bay com o nome em portugues ou com "Dublado", e as
  // series saem em pacotes de temporada ("S01 DUAL"), que a busca por
  // episodio nao acha.
  dubbedSearch('The Pirate Bay', 'pt-title', fromPirateBayList, false, (q) => `https://apibay.org/q.php?q=${q}`),
  dubbedSearch('The Pirate Bay', 'title-dublado', fromPirateBayList, false, (q) => `https://apibay.org/q.php?q=${q}`),
  dubbedSearch('The Pirate Bay', 'title-dual', fromPirateBayList, false, (q) => `https://apibay.org/q.php?q=${q}`),
  dubbedSearch('BT4G', 'season-dual', fromBt4g, true, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`),
  dubbedSearch('BitSearch', 'season-dual', fromBitSearch, false, (q) => `https://bitsearch.eu/api/v1/search?q=${q}&sort=seeders`),
  // So serie: no filme seria a mesma busca de 'dublado' la em cima.
  { ...dubbedSearch('BT4G', 'title-dublado', fromBt4g, true, (q) => `https://bt4gprx.com/search?q=${q}&page=rss&orderby=seeders`), types: ['series'] },
  {
    // TheRARBG pelo nome em portugues ("O Mandaloriano"), conferindo o IMDb.
    name: 'TheRARBG · Nome BR',
    textual: true,
    needsTitle: true,
    dubbed: true,
    adapt: fromTheRarbg,
    mirrors: [{
      url: (ctx) => {
        const q = dubbedQuery(ctx, 'pt')
        return q === null || !/^tt\d+$/.test(ctx.imdb) ? null : `https://therarbg.com/get-posts/keywords:${encodeURIComponent(q)}/?format=json`
      },
    }],
  },
  {
    // Serie no TheRARBG com "dual": a busca por texto confere o IMDb de volta.
    name: 'TheRARBG · Dublados',
    types: ['series'],
    textual: true,
    needsTitle: true,
    dubbed: true,
    adapt: fromTheRarbg,
    mirrors: [{
      url: (ctx) => {
        const q = dubbedQuery(ctx, 'dual')
        return q === null || !/^tt\d+$/.test(ctx.imdb) ? null : `https://therarbg.com/get-posts/keywords:${encodeURIComponent(q)}/?format=json`
      },
    }],
  },
  {
    // Nyaa: o maior acervo de anime, inclusive filmes e dublagens.
    name: 'Nyaa',
    needsTitle: true,
    search: true,
    text: true,
    adapt: fromNyaa,
    mirrors: [{ url: (ctx) => withQuery(ctx, (q) => `https://nyaa.si/?page=rss&q=${q}&s=seeders&o=desc`) }],
  },
]

/** Under the host's 15s, with room left for the worker to post the answer back. */
const RUN_BUDGET_MS = 12_000

/**
 * Under the server hop's 10s, and small enough that a provider can spend it
 * on every one of its mirrors and still finish inside RUN_BUDGET_MS.
 */
const ATTEMPT_MS = 5_000

const TYPES = new Set(['movie', 'series'])

/** Rejects anything that could leave the path segment it is interpolated into. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/

const timeout = Symbol('timeout')

/**
 * Resolves to `timeout` instead of rejecting, because a slow upstream is a
 * result — "nothing from here" — and not an error to propagate. The timer is
 * cleared on the winning path so a fast answer does not leave one armed: the
 * worker is killed at the end of the run either way, but a plugin that relies
 * on that to tidy up is a plugin that breaks the day it is reused.
 */
function withDeadline(promise, ms) {
  let timer
  const expiry = new Promise((resolve) => { timer = setTimeout(() => resolve(timeout), ms) })
  return Promise.race([promise, expiry]).finally(() => { clearTimeout(timer) })
}

/** `tt0111161`, or `tt0111161:1:2` for one episode. */
function streamId(target) {
  // The typeof is not redundant with the pattern: `SAFE_ID.test(undefined)`
  // tests the string "undefined", which matches, and a missing id would sail
  // through to become a path segment.
  if (typeof target.id !== 'string' || !SAFE_ID.test(target.id)) throw new Error('unusable id')
  if (target.type !== 'series') return target.id
  const season = Number(target.season)
  const episode = Number(target.episode)
  if (!Number.isInteger(season) || !Number.isInteger(episode) || season < 0 || episode < 0) {
    throw new Error('series target without a season and episode')
  }
  return `${target.id}:${season}:${episode}`
}

/**
 * One request. Returns the stream array, or null when the answer was not one —
 * a status the upstream refused, a body that is not JSON, an object with no
 * `streams` key at all. Null is what makes the caller try the bare path: an
 * empty `streams` array is an answer ("no sources"), a missing one is not.
 */
async function fetchStreams(api, url, adapt, asText = false) {
  const response = await api.fetch(url)
  if (!response.ok) return null
  let body
  try {
    body = asText ? await response.text() : await response.json()
  } catch {
    return null
  }
  if (asText ? typeof body !== 'string' : typeof body !== 'object' || body === null) return null
  return adapt(body)
}

/** What a Stremio addon answers with, and the default when a provider says nothing else. */
const stremioStreams = (body) => (Array.isArray(body.streams) ? body.streams : null)

/**
 * One mirror. A mirror with a `url` of its own builds it and that is the whole
 * request; the rest are Stremio addons, tried on the configured path first and
 * the bare path as the fallback. The retry is what keeps a drifted option key
 * from taking the mirror down with it: worst case the addon answers
 * unfiltered, which is worse than configured and far better than nothing.
 */
/**
 * Addons avisam de erro com uma "fonte" falsa: sem torrent, com um nome tipo
 * "[⛔️] Comet" e a explicacao na descricao. Nao e fonte: some da lista, e o
 * espelho que so respondeu isso conta como vazio, para o proximo ser tentado.
 */
const NOTICE = /⛔|❌|🚫|\b(error|erro|disabled|desativad|invalid|rate.?limit|debrid provider|configure)\b/i

function isNotice(raw) {
  if (typeof raw !== 'object' || raw === null || typeof raw.infoHash === 'string') return false
  const text = `${raw.name ?? ''} ${raw.title ?? ''} ${raw.description ?? ''}`
  return NOTICE.test(text)
}

/** Uma fonte sozinha nao afoga a lista (o Comet chega a mandar 1.600). */
const MAX_PER_PROVIDER = 120

async function ask(api, provider, mirror, ctx) {
  const all = await askRaw(api, provider, mirror, ctx)
  // Quem busca por texto (o indexador) devolve tudo com o nome da serie:
  // pacotes de outras temporadas, episodios vizinhos. So fica o que pode ser
  // o episodio pedido.
  const episode = (provider.needsTitle || provider.textual) && ctx.type === 'series' ? (raw) => episodeFits(raw, ctx.id) : () => true
  // Busca livre por texto devolve tudo que parece: "Loki" traz o filme de 2011,
  // "Spider-Man" traz os outros seis. Todas as palavras do titulo, ou nao serve.
  const named = provider.search ? (raw) => titleFits(raw, ctx.title) || (ctx.titlePt !== '' && titleFits(raw, ctx.titlePt)) : () => true
  // As buscas de dublados so devolvem o que e dublado: o nome em portugues ou
  // a marca no release. "Dual" com espanhol latino, hindi etc. nao conta.
  const dubbed = provider.dubbed ? (raw) => looksDubbed(raw) || (ptDiffers(ctx) && titleFits(raw, ctx.titlePt)) : () => true
  return all.filter((raw) => !isNotice(raw) && episode(raw) && named(raw) && dubbed(raw)).slice(0, MAX_PER_PROVIDER)
}

/**
 * Pode ser o episodio `id` ("tt...:temporada:episodio")? Um SxxEyy no nome
 * decide sozinho; senao, "2ª Temporada" / "Temporada 2" / "Season 2" / "S02"
 * decidem pela temporada (um pacote da temporada certa serve: o app escolhe o
 * arquivo do episodio dentro dele). Sem nenhuma marcacao, fica.
 */
export function episodeFits(raw, id) {
  const [, s, e] = String(id).split(':').map(Number)
  if (!Number.isFinite(s) || !Number.isFinite(e)) return true
  const text = `${raw?.title ?? ''} ${raw?.name ?? ''} ${raw?.behaviorHints?.filename ?? ''}`
  const episodes = [...text.matchAll(/s(\d{1,2})[\s._-]*e(\d{1,3})(?!\d)/gi)].map((m) => [Number(m[1]), Number(m[2])])
  if (episodes.length > 0) return episodes.some(([season, episode]) => season === s && episode === e)
  const seasons = [
    ...[...text.matchAll(/(\d{1,2})\s*[ªaº°]?\s*temporada/gi)].map((m) => Number(m[1])),
    ...[...text.matchAll(/temporada\s*(\d{1,2})/gi)].map((m) => Number(m[1])),
    ...[...text.matchAll(/season\s*(\d{1,2})/gi)].map((m) => Number(m[1])),
    ...[...text.matchAll(/(?<![a-z\d])s(\d{1,2})(?![\de])/gi)].map((m) => Number(m[1])),
  ]
  return seasons.length === 0 || seasons.includes(s)
}

async function askRaw(api, provider, mirror, ctx) {
  const adapt = provider.adapt ? (body) => provider.adapt(body, ctx) : stremioStreams
  if (mirror.url) {
    const url = mirror.url(ctx)
    return url === null ? [] : (await fetchStreams(api, url, adapt, provider.text === true)) ?? []
  }
  const bare = `${mirror.base}/stream/${ctx.type}/${ctx.id}.json`
  if (mirror.config) {
    const configured = await fetchStreams(api, `${mirror.base}/${mirror.config}/stream/${ctx.type}/${ctx.id}.json`, adapt)
    if (configured !== null) return configured
  }
  return (await fetchStreams(api, bare, adapt)) ?? []
}

/**
 * Stremio deprecated `title` in favour of `description`, and the newer addons
 * moved: Comet and MediaFusion describe a release in `description` and leave
 * `title` unset. juntos.lol reads only `title` (`parseStreams` in
 * web/src/catalog/streams.ts), so those rows arrive with no release name, no
 * size, no seeder count and no language flags — and `streamResolution`, with
 * nothing to read, files every one of them under `sd`.
 *
 * Copying one field to the other is the whole fix, and it has to happen here
 * because the other side has no idea the field exists.
 */
function describe(stream) {
  const title = typeof stream.title === 'string' ? stream.title : ''
  const description = typeof stream.description === 'string' ? stream.description : ''
  if (description === '') return stream
  if (title === '') return { ...stream, title: description }
  if (title.includes('👤') || title.includes('💾')) return stream
  // A title that is only a release name, next to a description that carries the
  // numbers: take the marked lines and leave the prose, so the label does not
  // end up saying the same thing twice.
  const marked = description.split('\n').filter((line) => /👤|💾|⚙️/.test(line))
  return marked.length === 0 ? stream : { ...stream, title: `${title}\n${marked.join(' ')}` }
}

/** Binary units, and the spelling `parseStreamTitle` knows how to read back. */
function humanSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1 }
  return `${unit === 0 ? value : value.toFixed(2)} ${units[unit]}`
}

/**
 * Folds seeder count and size into the title, where the app looks for them.
 *
 * Mico-Leão Dublado carries both as top-level fields — `seeders` and `size` in
 * its stream model — while `parseStreamTitle` only ever reads the `👤` and `💾`
 * markers out of the title text. So the numbers are right there in the payload
 * and the row still renders without them, which is also what keeps `seeded()`
 * from being able to tell a dead torrent from a quiet one.
 */
function stats(stream) {
  const title = typeof stream.title === 'string' ? stream.title : ''
  if (title.includes('👤') || title.includes('💾')) return stream
  const hints = typeof stream.behaviorHints === 'object' && stream.behaviorHints !== null
    ? stream.behaviorHints
    : {}
  const bytes = [stream.size, hints.videoSize].find((v) => Number.isFinite(v) && v > 0)
  const parts = []
  if (Number.isFinite(stream.seeders)) parts.push(`👤 ${Math.trunc(stream.seeders)}`)
  if (bytes !== undefined) parts.push(`💾 ${humanSize(bytes)}`)
  if (parts.length === 0) return stream
  return { ...stream, title: title === '' ? parts.join(' ') : `${title}\n${parts.join(' ')}` }
}

/**
 * `👤 0`, written out. Only a count that is actually legible counts: a stream
 * that never says is never dropped.
 */
const SEEDERS = /👤\s*(\d+)/

/**
 * Drops a torrent that says, in its own description, that nobody is seeding it.
 *
 * juntos.lol reads torrent bytes from the swarm. No peers means no bytes, and
 * what the host sees is not "no seeders" but a remux that dies on the first
 * read — `Error: Assertion failed.` out of the parser, zero tracks, zero
 * duration. That failure is indistinguishable, on screen, from a corrupt file.
 *
 * This matters most for Comet, which without a debrid account answers from
 * cache indexes: hashes that a debrid service holds, which is not the same as
 * hashes the open swarm still carries.
 */
function seeded(stream) {
  const count = SEEDERS.exec(typeof stream.title === 'string' ? stream.title : '')
  return count === null || Number(count[1]) > 0
}

const MAGNET_BTIH = /^magnet:\?.*\bxt=urn:btih:([0-9a-fA-F]{40})\b/

/**
 * Turns a stream juntos.lol would drop into one it can open, where that is
 * only a matter of spelling.
 *
 * `readLocation` in web/src/catalog/streams.ts takes a 40-hex `infoHash` or an
 * `https:` `url`, and nothing else — so a `url` holding a `magnet:` URI, which
 * is how Comet and MediaFusion hand back a torrent when no debrid account is
 * configured, is thrown away without a word. The infohash is right there in
 * the URI; moving it to the field the app reads is the whole fix.
 *
 * Only the 40-hex form is converted. A base32 infohash would need decoding to
 * bytes and back to hex, and it is rare enough not to be worth carrying.
 */
function normalize(stream) {
  if (typeof stream.infoHash === 'string' || typeof stream.url !== 'string') return stream
  const magnet = MAGNET_BTIH.exec(stream.url)
  if (!magnet) return stream
  // `url` sai por descarte: o infohash passa a ser o campo que o app le.
  const { url: _url, ...rest } = stream
  return { ...rest, infoHash: magnet[1].toLowerCase() }
}

/**
 * Stamps the provider onto a stream that did not name its own source.
 *
 * The app reads the source from the `⚙️` marker, and only on the line that
 * also carries `👤` or `💾` — `parseStreamTitle` finds the stats line first and
 * reads everything else out of it. So when an addon gives no numbers at all,
 * the marker needs a line of its own with a bare `💾` on it: the size pattern
 * wants digits and finds none, which leaves the size empty and the source set.
 *
 * Worth the trouble because a row that cannot say where it came from is a row
 * nobody can debug — including me, looking at a screenshot of it.
 */
function attribute(stream, provider) {
  const title = typeof stream.title === 'string' ? stream.title : ''
  if (title.includes('⚙️')) return stream
  const lines = title === '' ? [] : title.split('\n')
  const at = lines.findIndex((line) => line.includes('👤') || line.includes('💾'))
  if (at >= 0) lines[at] = `${lines[at]} ⚙️ ${provider}`
  else lines.push(`💾 ⚙️ ${provider}`)
  return { ...stream, title: lines.join('\n') }
}

/**
 * Codecs the juntos.lol worker cannot plan, spelled the way release names
 * spell them.
 *
 * The worker builds its FFmpeg plan from an `audio_action` matrix that knows
 * aac, ac3, eac3, dts, dca, opus, flac, mp3 and vorbis — and **not truehd**.
 * Its own test says so (`refuses_unlisted_codecs_clearly`, in
 * ss-worker/ss-remux/src/plan.rs). One unlisted track kills the whole plan,
 * because the matrix is consulted per stream with `?`: a release whose
 * Portuguese dub is plain AC-3 still fails when the original track is TrueHD.
 *
 * What the host sees when that happens is "remote remux failed" with no
 * reason, after minutes of downloading — the server keeps the real message in
 * its own log. Dropping these here costs a row nobody could have played and
 * saves that whole trip.
 *
 * DTS is deliberately not on this list: the matrix takes it and converts.
 */
// Sem \b no fim: "TrueHD7.1" e "TrueHD.Atmos" grudam o numero no nome.
const UNPLAYABLE_AUDIO = /\btrue[\s._-]?hd|\batmos\b/i

/** False when the release name says it carries audio the worker will refuse. */
function preparable(stream) {
  return !UNPLAYABLE_AUDIO.test(typeof stream.title === 'string' ? stream.title : '')
}

/** Everything one raw stream goes through, or null when it is not usable. */
function refine(raw, provider) {
  if (typeof raw !== 'object' || raw === null) return null
  const stream = normalize(attribute(stats(describe(raw)), provider))
  return seeded(stream) && preparable(stream) ? stream : null
}

/** Same torrent from two providers is one row; the first spelling of it wins. */
function dedupe(streams) {
  const seen = new Set()
  const out = []
  for (const stream of streams) {
    const key = typeof stream.infoHash === 'string'
      ? `${stream.infoHash.toLowerCase()}:${stream.fileIdx ?? ''}`
      : typeof stream.url === 'string' ? `url:${stream.url}` : null
    if (key === null || seen.has(key)) continue
    seen.add(key)
    out.push(stream)
  }
  return out
}

/**
 * One provider: its mirrors in order, stopping at the first that gives
 * something. A mirror that times out or answers empty gave nothing, so the
 * next is tried either way — while the run still has time to try it.
 */
async function askProvider(api, provider, ctx, remaining) {
  for (const mirror of provider.mirrors) {
    const budget = remaining()
    if (budget <= 0) break
    const result = await withDeadline(ask(api, provider, mirror, ctx), budget)
    if (result !== timeout && result.length > 0) return result
  }
  return []
}

export async function streams(target, api) {
  if (typeof target !== 'object' || target === null) throw new Error('no target')
  const { type } = target
  if (!TYPES.has(type)) throw new Error(`unsupported type: ${String(type)}`)
  const id = streamId(target)

  // One clock for the whole resolution, so that a provider working through its
  // mirrors cannot push the run past the budget the host allows it.
  const deadline = Date.now() + RUN_BUDGET_MS
  const remaining = () => Math.min(ATTEMPT_MS, deadline - Date.now())

  const asking = PROVIDERS.filter((provider) => !provider.types || provider.types.includes(type))

  // The indexers search by text, and a plugin is handed an IMDb id and nothing
  // else. One lookup, before the fan-out, shared by every provider that needs
  // it — and only paid for when one of them is in play.
  // O nome em ingles (Cinemeta) e o em portugues (TMDB), juntos: um nao espera o outro.
  const [title, titlePt] = asking.some((provider) => provider.needsTitle) && remaining() > 0
    ? await Promise.all([
      withDeadline(lookupTitle(api, type, target.id), remaining()),
      asking.some((provider) => provider.dubbed) ? withDeadline(lookupTitlePt(api, type, target.id).catch(() => null), remaining()) : null,
    ])
    : [null, null]
  const ctx = {
    type,
    id,
    imdb: target.id,
    title: typeof title === 'string' ? title : '',
    titlePt: typeof titlePt === 'string' ? titlePt : '',
  }

  const answers = await Promise.all(asking.map(async (provider) => {
    const found = await askProvider(api, provider, ctx, remaining)
    return found.map((raw) => refine(raw, provider.name)).filter((stream) => stream !== null)
  }))
  // Concatenated in PROVIDERS order, because that order is what a viewer reads.
  return dedupe(answers.flat())
}
