import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MetaDetails } from './MetaDetails'
import { resolveStreams } from '../plugins/resolve'
import type { CatalogMeta } from './tmdb'

vi.mock('./tmdb', async () => {
  const actual = await vi.importActual<typeof import('./tmdb')>('./tmdb')
  return {
    ...actual,
    fetchMeta: vi.fn(async () => ({
      id: 'tt1', type: 'movie', name: 'Duna', poster: '', releaseInfo: '2021',
      background: '', logo: '', description: '', runtime: '', imdbRating: '',
      genres: [], cast: [], director: [], videos: [], trailers: [],
    })),
  }
})

vi.mock('../plugins/resolve', () => ({ resolveStreams: vi.fn() }))

const meta: CatalogMeta = { id: 'tt1', type: 'movie', name: 'Duna', poster: '', releaseInfo: '2021' }
const open = { meta }

const show = (mode: 'create' | 'host') => render(
  <MetaDetails
    open={open}
    mode={mode}
    onClose={() => undefined}
    onPickStream={() => undefined}
    onOpenPlugins={() => undefined}
  />,
)

describe('MetaDetails and its empty states', () => {
  beforeEach(() => { vi.mocked(resolveStreams).mockReset() })

  it('runs plugins for the person who will actually open the source', async () => {
    vi.mocked(resolveStreams).mockResolvedValue({ kind: 'streams', streams: [], failed: [] })
    show('create')
    await vi.waitFor(() => expect(resolveStreams).toHaveBeenCalled())
  })

  it('invites you to install when nothing is installed', async () => {
    vi.mocked(resolveStreams).mockResolvedValue({ kind: 'no-plugins' })
    show('create')
    expect(await screen.findByText(/nenhum plugin instalado/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /instalar um plugin/i })).toBeInTheDocument()
  })

  it('says the plugins found nothing, which is a different problem', async () => {
    vi.mocked(resolveStreams).mockResolvedValue({ kind: 'streams', streams: [], failed: [] })
    show('create')
    expect(await screen.findByText(/nenhum plugin conseguiu reproduzir/i)).toBeInTheDocument()
  })

  it('names the plugins that broke instead of telling you to install more', async () => {
    vi.mocked(resolveStreams).mockResolvedValue({ kind: 'streams', streams: [], failed: ['Acme'] })
    vi.mocked(resolveStreams).mockClear()
    show('create')
    // Todos falhando juntos ganha uma segunda tentativa sozinha (4 s) antes
    // de virar erro na tela.
    expect(await screen.findByText(/os plugins falharam/i, undefined, { timeout: 6_000 })).toBeInTheDocument()
    expect(vi.mocked(resolveStreams)).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/Acme/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /instalar um plugin/i })).toBeNull()
  }, 10_000)
})
