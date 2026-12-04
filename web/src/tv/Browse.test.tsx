import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogMeta } from '../catalog/tmdb'
import { Browse } from './Browse'
import { hero } from './media'
import { writeRow } from './saved'

vi.mock('../catalog/tmdb', async (original) => ({
  ...await original<typeof import('../catalog/tmdb')>(),
  fetchCatalog: () => new Promise(() => undefined),
  fetchMeta: () => Promise.resolve(null),
}))

const film = (n: number): CatalogMeta => ({
  id: `tt${n}`, type: 'movie', name: `Filme ${n}`, releaseInfo: '2026', poster: '',
  background: `https://image.tmdb.org/t/p/original/fundoDoFilme${n}.jpg`,
})
const ROWS = [{ key: 'top', title: 'Em alta', type: 'movie' as const }]

describe('Browse', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows the saved row at once, with its first title on top', () => {
    writeRow('movie', undefined, [film(1), film(2)])
    render(<Browse rows={ROWS} active onOpen={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Filme 2' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Filme 1' })).toBeInTheDocument()
  })

  // Dois irmaos com a mesma `key`: o React deixava para tras uma luz ambiente
  // do tamanho da tela a cada titulo, e a navegacao ficava cada vez mais lenta.
  it('leaves nothing behind when the title on top changes', () => {
    writeRow('movie', undefined, [1, 2, 3, 4].map(film))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(<Browse rows={ROWS} active onOpen={() => undefined} />)
    for (const n of [2, 3, 4]) {
      act(() => { hero.set(film(n)); vi.advanceTimersByTime(400) })
      expect(screen.getByRole('heading', { name: `Filme ${n}` })).toBeInTheDocument()
      expect(container.querySelectorAll('.tv-ambient')).toHaveLength(1)
      expect(container.querySelectorAll('.tv-hero-info')).toHaveLength(1)
    }
    expect(errors).not.toHaveBeenCalled()
  })

  // Menos cliques: Assistir no destaque toca o titulo sem abrir a pagina dele.
  it('plays the title on top straight from the hero, and the arrow moves to the next one', () => {
    writeRow('movie', undefined, [1, 2, 3].map(film))
    const played: string[] = []
    render(<Browse rows={ROWS} active onOpen={() => undefined} onPlay={(meta) => played.push(meta.name)} />)
    act(() => { hero.set(film(1)); vi.advanceTimersByTime(400) })
    fireEvent.click(screen.getByRole('button', { name: /Assistir/ }))
    expect(played).toEqual(['Filme 1'])
    fireEvent.click(screen.getByRole('button', { name: 'Próximo destaque' }))
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.getByRole('heading', { name: 'Filme 2' })).toBeInTheDocument()
  })
})
