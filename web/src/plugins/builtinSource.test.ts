import { describe, expect, it } from 'vitest'
import { manifest, streams } from './builtin-source.js'
import { parseManifest } from './manifest'

// O plugin que vai dentro do site tem de passar pelo mesmo portao que um
// trazido de fora. Se ele nao passar, o catalogo abre sem fonte nenhuma e o
// motivo so aparece no console de quem for procurar.
describe('a fonte que vem com o site', () => {
  it('e um manifesto que o proprio site aceita', () => {
    const lido = parseManifest(manifest)

    expect(lido.id).toBe('juntos-torrent-sources')
    expect(lido.hosts.length).toBeGreaterThan(0)
    // Todo host declarado tem de ser um nome, nao um endereco com esquema:
    // e assim que a pagina compara antes de deixar o plugin buscar.
    for (const host of lido.hosts) expect(host).not.toContain('/')
  })

  it('exporta o ponto de entrada que o runtime chama', () => {
    expect(typeof streams).toBe('function')
  })
})

describe('as fontes brasileiras e os avisos falsos', () => {
  const torrent = (name: string, hash: string) => ({ name, title: `${name}\n👤 40 💾 2 GB`, infoHash: hash.repeat(40).slice(0, 40), fileIdx: 0 })

  // Um api.fetch falso: cada host responde o que um addon real responderia.
  function fakeApi(byHost: Record<string, unknown>) {
    const asked: string[] = []
    return {
      asked,
      api: {
        fetch: async (url: string) => {
          asked.push(url)
          const host = new URL(url).hostname
          const body = byHost[host] ?? { streams: [] }
          return { ok: true, status: 200, url, text: async () => JSON.stringify(body), json: async () => body }
        },
      },
    }
  }

  it('declara os hosts novos e pede o Mico-Leao ao Torrentio', async () => {
    expect((manifest as { hosts: string[] }).hosts).toEqual(expect.arrayContaining(['addon.peerflix.mov', 'stremio-betor.onrender.com']))
    const { api, asked } = fakeApi({})
    await streams({ type: 'movie', id: 'tt0816692' }, api)
    expect(asked.some((url) => url.includes('addon.peerflix.mov/language=pt/'))).toBe(true)
    expect(asked.some((url) => url.includes('stremio-betor.onrender.com/stream/movie/tt0816692'))).toBe(true)
    expect(asked.some((url) => url.includes('torrentio') && url.includes('micoleaodublado'))).toBe(true)
  })

  it('descarta o aviso disfarcado de fonte e ainda assim mostra as fontes reais', async () => {
    const { api } = fakeApi({
      'comet.feels.legal': { streams: [{ name: '[⛔️] Comet', description: 'Non-debrid searches disabled', url: 'https://x.example/playback/1' }] },
      'comet.elfhosted.com': { streams: [torrent('Comet real', 'c')] },
      'stremio-betor.onrender.com': { streams: [torrent('BeTor\n[bludv]', 'b')] },
    })
    const list = await streams({ type: 'series', id: 'tt0944947', season: 1, episode: 1 }, api)
    const names = (list as Array<{ name?: string; title?: string }>).map((s) => `${s.name} ${s.title}`).join(' | ')
    expect(names).not.toMatch(/⛔/)
    expect(names).toMatch(/Comet real/)
    expect(names).toMatch(/BeTor/)
  })
})

describe('episodeFits (o indexador busca so pelo nome da serie)', () => {
  it('keeps the asked episode and its season pack, drops other seasons and episodes', async () => {
    const { episodeFits } = await import('./builtin-source.js') as unknown as { episodeFits: (raw: unknown, id: string) => boolean }
    const id = 'tt9140554:1:1'
    expect(episodeFits({ title: 'Loki S01E01 1080p' }, id)).toBe(true)
    expect(episodeFits({ title: 'Loki - 1ª Temporada Completa' }, id)).toBe(true)
    expect(episodeFits({ title: 'Loki (2021) Dublado' }, id)).toBe(true)
    expect(episodeFits({ title: 'Loki 2ª Temporada Completa' }, id)).toBe(false)
    expect(episodeFits({ title: 'Loki S01E03 Dual' }, id)).toBe(false)
    expect(episodeFits({ title: 'Loki S02 Dual' }, id)).toBe(false)
    expect(episodeFits({ title: 'Homem de Ferro' }, 'tt0371746')).toBe(true)
  })
})

describe('fontes novas (TPB e EZTV)', () => {
  it('le uma linha do apibay e ignora o "sem resultado"', async () => {
    const { fromPirateBay } = await import('./builtin-source.js') as unknown as { fromPirateBay: (raw: unknown) => { infoHash: string; title: string } | null }
    expect(fromPirateBay({ id: '0', name: 'No results returned', info_hash: '0'.repeat(40) })).toBeNull()
    const row = fromPirateBay({ id: '1', name: 'Filme.2021.1080p.DUAL', info_hash: 'A'.repeat(40), seeders: '12', size: '2147483648' })
    expect(row?.infoHash).toBe('a'.repeat(40))
    expect(row?.title).toContain('👤 12')
    expect(row?.title).toContain('💾 2.00 GB')
  })

  it('do EZTV so fica o episodio pedido', async () => {
    const { fromEztv } = await import('./builtin-source.js') as unknown as { fromEztv: (raw: unknown, ctx: unknown) => unknown }
    const raw = { hash: 'b'.repeat(40), season: '1', episode: '2', seeds: 5, size_bytes: '1000', filename: 'Show.S01E02.mkv' }
    expect(fromEztv(raw, { id: 'tt1:1:2' })).not.toBeNull()
    expect(fromEztv(raw, { id: 'tt1:1:3' })).toBeNull()
  })
})

type Stream = { infoHash: string; title: string; name: string }
type Rows = Stream[]
/** O .d.ts so declara manifest e streams; os adaptadores sao testados aqui. */
const load = async () => await import('./builtin-source.js') as unknown as {
  searchText: (ctx: unknown) => string | null
  titleFits: (raw: unknown, title: string) => boolean
  fromTheRarbg: (body: unknown, ctx: unknown) => Rows | null
  fromYts: (body: unknown, ctx: unknown) => Rows | null
  fromLimeTorrents: (text: string) => Rows
  fromBt4g: (text: string) => Rows
  fromTorrentDownloads: (text: string) => Rows
  fromNyaa: (text: string) => Rows
  release: (source: string, name: string, hash: string, seeds: unknown, bytes: unknown) => Stream | null
  looksDubbed: (raw: unknown) => boolean
  dubbedQuery: (ctx: unknown, how: string) => string | null
}

describe('fontes da 4.7 (TheRARBG, YTS, buscas por texto e RSS)', () => {
  const H = 'a'.repeat(40)

  it('monta a busca com SxxEyy na serie e so o titulo no filme', async () => {
    const { searchText } = await load()
    expect(searchText({ type: 'series', id: 'tt1:1:2', title: 'Loki' })).toBe('Loki S01E02')
    expect(searchText({ type: 'movie', id: 'tt1', title: 'Duna' })).toBe('Duna')
    expect(searchText({ type: 'movie', id: 'tt1', title: '' })).toBeNull()
  })

  it('a busca por texto so aceita release com todas as palavras do titulo', async () => {
    const { titleFits } = await load()
    const raw = (name: string) => ({ title: `${name}\n👤 3` })
    expect(titleFits(raw('Spider.Man.No.Way.Home.2021.1080p'), 'Spider-Man: No Way Home')).toBe(true)
    expect(titleFits(raw('Spider-Man.Far.From.Home.2019'), 'Spider-Man: No Way Home')).toBe(false)
    expect(titleFits(raw('Qualquer coisa'), '')).toBe(true)
  })

  it('TheRARBG descarta o que tem outro IMDb', async () => {
    const { fromTheRarbg } = await load()
    const got = fromTheRarbg({ results: [
      { n: 'Certo', h: H.toUpperCase(), se: 4, s: 1024 ** 3, i: 'tt1' },
      { n: 'Outro', h: 'b'.repeat(40), se: 4, s: 1, i: 'tt2' },
    ] }, { imdb: 'tt1' })
    expect(got).toHaveLength(1)
    expect(got?.[0]).toMatchObject({ infoHash: H, name: 'TheRARBG' })
    expect(got?.[0].title).toContain('⚙️ TheRARBG')
  })

  it('YTS vira um release por qualidade, so do filme pedido', async () => {
    const { fromYts } = await load()
    const got = fromYts({ status: 'ok', data: { movies: [
      { imdb_code: 'tt1', title_long: 'Filme (2020)', torrents: [{ hash: H, quality: '1080p', type: 'bluray', seeds: 9, size_bytes: 2e9 }] },
      { imdb_code: 'tt9', title_long: 'Outro', torrents: [{ hash: H, quality: '720p' }] },
    ] } }, { imdb: 'tt1' })
    expect(got).toHaveLength(1)
    expect(got?.[0].title).toMatch(/^Filme \(2020\) 1080p bluray/)
  })

  it('le os feeds RSS (LimeTorrents, BT4G, TorrentDownloads, Nyaa)', async () => {
    const m = await load()
    const lime = `<rss><item><title>Loki S01E01 720p</title><size>1336698426</size><description>Seeds: 75 , Leechers 29</description><enclosure url="https://itorrents.net/torrent/${H.toUpperCase()}.torrent?title=x" type="application/x-bittorrent" /></item></rss>`
    expect(m.fromLimeTorrents(lime)[0]).toMatchObject({ infoHash: H, name: 'LimeTorrents' })
    expect(m.fromLimeTorrents(lime)[0].title).toContain('👤 75')

    const bt4g = `<rss><item><title>Loki.S01E01.1080p</title><link>magnet:?xt=urn:btih:${H}&amp;dn=Loki</link></item></rss>`
    expect(m.fromBt4g(bt4g)[0]).toMatchObject({ infoHash: H })

    const td = `<rss><item><title>- Loki S01E01 2160p</title><size>8766299553</size><seeders>56</seeders><info_hash>${H}</info_hash></item></rss>`
    expect(m.fromTorrentDownloads(td)[0].title).toMatch(/^Loki S01E01 2160p\n👤 56 💾/)

    const nyaa = `<rss><item><title>[Grupo] Frieren - 01 (1080p)</title><nyaa:seeders>8</nyaa:seeders><nyaa:infoHash>${H}</nyaa:infoHash><nyaa:size>1.4 GiB</nyaa:size></item></rss>`
    expect(m.fromNyaa(nyaa)[0].title).toContain('💾 1.40 GB')
  })

  it('converte hash base32 de magnet antigo para hex', async () => {
    const { release } = await load()
    // base32 de 20 bytes zero = 32 "A"
    expect(release('X', 'n', 'A'.repeat(32), 1, 1)?.infoHash).toBe('0'.repeat(40))
    expect(release('X', 'n', 'nao-e-hash', 1, 1)).toBeNull()
  })
})

describe('buscas de dublados (4.8)', () => {
  it('reconhece dublado em PT e descarta dual de outros idiomas', async () => {
    const { looksDubbed } = await load()
    const raw = (name: string) => ({ title: `${name}\n👤 3` })
    expect(looksDubbed(raw('Loki.S01E01.1080p.WEB-DL.5.1.DUAL.COMANDO.TO'))).toBe(true)
    expect(looksDubbed(raw('Thunderbolts.2025.1080p.WEBRip.Dublado.mkv'))).toBe(true)
    expect(looksDubbed(raw('Filme 2024 Nacional 1080p'))).toBe(true)
    expect(looksDubbed(raw('What.If.S01E01.2021.WEB-DL.1080p-Dual-Lat'))).toBe(false)
    expect(looksDubbed(raw('Loki S01E04 Dual (2160p WEBRip x265 10bit DolbyAtmos) - [Musafirboy]'))).toBe(false)
    expect(looksDubbed(raw('Agatha.all.along.s01e01.720p.web-dl.dual.ddp5.1.atmos.h.264-Full4Movies.mkv'))).toBe(false)
    expect(looksDubbed(raw('Loki.S01E01.1080p.WEB.h264'))).toBe(false)
  })

  it('busca pelo nome em portugues so quando ele difere do ingles', async () => {
    const { dubbedQuery } = await load()
    const ctx = { type: 'series', id: 'tt18923754:1:1', title: 'Daredevil: Born Again', titlePt: 'Demolidor: Renascido' }
    expect(dubbedQuery(ctx, 'pt')).toBe('Demolidor: Renascido S01E01')
    expect(dubbedQuery(ctx, 'dual')).toBe('Daredevil: Born Again S01E01 dual')
    expect(dubbedQuery({ ...ctx, titlePt: 'Daredevil - Born Again' }, 'pt')).toBeNull()
    expect(dubbedQuery({ ...ctx, titlePt: '' }, 'pt')).toBeNull()
  })
})

describe('buscas do catalogo Disney+ (4.9)', () => {
  it('monta as buscas por nome BR, pela serie inteira e pelo pacote da temporada', async () => {
    const { dubbedQuery } = await load()
    const serie = { type: 'series', id: 'tt8111088:2:3', title: 'The Mandalorian', titlePt: 'O Mandaloriano' }
    expect(dubbedQuery(serie, 'pt-title')).toBe('O Mandaloriano')
    expect(dubbedQuery(serie, 'title-dublado')).toBe('The Mandalorian dublado')
    expect(dubbedQuery(serie, 'season-dual')).toBe('The Mandalorian S02 dual')
    const filme = { type: 'movie', id: 'tt22022452', title: 'Inside Out 2', titlePt: 'Divertida Mente 2' }
    expect(dubbedQuery(filme, 'season-dual')).toBeNull()
    expect(dubbedQuery(filme, 'title-dual')).toBe('Inside Out 2 dual')
    expect(dubbedQuery({ ...filme, titlePt: 'Inside Out 2' }, 'pt-title')).toBeNull()
  })

  it('le a resposta inteira do apibay', async () => {
    const m = await import('./builtin-source.js') as unknown as { fromPirateBayList: (body: unknown) => Array<{ infoHash: string }> | null }
    expect(m.fromPirateBayList([{ id: '1', name: 'O Mandaloriano S01 DUAL', info_hash: 'c'.repeat(40), seeders: '3', size: '10' }])?.[0].infoHash).toBe('c'.repeat(40))
    expect(m.fromPirateBayList({})).toBeNull()
  })
})
