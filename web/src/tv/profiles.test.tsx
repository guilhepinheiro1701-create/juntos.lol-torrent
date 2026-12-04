import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readList, toggleList } from '../myList'
import { readRecents } from '../recents'
import { tasteRows } from './data'
import { ProfilePicker, QrCode } from './ProfileScreens'
import { MAIN_ID, readProfiles, removeProfile, resetProfilesForTest, saveProfile, selectProfile, sessionProfile } from './profiles'

const listed = { type: 'movie' as const, id: 'tmdb:1', name: 'Um', poster: '', background: '', releaseInfo: '2020' }

describe('profiles', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); resetProfilesForTest() })
  afterEach(cleanup)

  it('turns what the TV already had into the main profile without moving it', () => {
    localStorage.setItem('ss.mylist.v1', JSON.stringify([{ ...listed, addedAt: 1 }]))
    localStorage.setItem('ss.recents.v1', JSON.stringify([{ key: 'movie:x', type: 'movie', catalogId: 'x', name: 'X', poster: '', background: '', pick: { stream: {}, target: {} }, positionMs: 1, durationMs: 9, updatedAt: 1 }]))
    expect(readProfiles().profiles).toEqual([{ id: MAIN_ID, name: 'Principal', avatar: 'p1' }])
    selectProfile(MAIN_ID)
    expect(readList().map((e) => e.name)).toEqual(['Um'])
    expect(readRecents().map((e) => e.name)).toEqual(['X'])
    expect(localStorage.getItem('ss.mylist.v1')).not.toBeNull()
  })

  it('keeps a separate list for each profile', () => {
    localStorage.setItem('ss.mylist.v1', JSON.stringify([{ ...listed, addedAt: 1 }]))
    const ana = saveProfile({ name: '  Ana  ', avatar: 'a4' })!
    expect(ana.name).toBe('Ana')
    selectProfile(ana.id)
    expect(readList()).toEqual([])
    toggleList({ ...listed, id: 'tmdb:2', name: 'Dois' })
    expect(readList().map((e) => e.name)).toEqual(['Dois'])
    selectProfile(MAIN_ID)
    expect(readList().map((e) => e.name)).toEqual(['Um'])
    expect(sessionProfile()).toBe(MAIN_ID)
  })

  it('deletes a profile with its data, but never the main one', () => {
    const ana = saveProfile({ name: 'Ana', avatar: 'a2' })!
    selectProfile(ana.id)
    toggleList(listed)
    removeProfile(ana.id)
    removeProfile(MAIN_ID)
    expect(readProfiles().profiles.map((p) => p.id)).toEqual([MAIN_ID])
    expect(Object.keys(localStorage).some((key) => key.endsWith(`@${ana.id}`))).toBe(false)
  })

  it('drops photos that are not from this server', () => {
    localStorage.setItem('ss.tv.profiles.v1', JSON.stringify({ profiles: [{ id: 'main', name: 'P', avatar: 'a1', photo: 'https://evil.example/x.jpg' }, { id: 'bb', name: 'B', avatar: 'a2', photo: '/profile-photos/0123456789abcdef0123456789abcdef.jpg' }] }))
    const [main, other] = readProfiles().profiles
    expect(main.photo).toBeUndefined()
    expect(other.photo).toBe('/profile-photos/0123456789abcdef0123456789abcdef.jpg')
  })

  it('asks who is watching and enters the chosen profile', () => {
    saveProfile({ name: 'Ana', avatar: 'a3' })
    const onPick = vi.fn()
    render(<ProfilePicker onPick={onPick} onBack={() => {}} />)
    expect(screen.getByText('Quem está assistindo?')).toBeTruthy()
    fireEvent.click(screen.getByText('Ana'))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ana' }))
  })

  it('draws a QR code for the upload page', () => {
    const { container } = render(<QrCode text="http://192.168.0.220:8099/foto/0123456789abcdef0123456789abcdef" size={300} />)
    expect(container.querySelector('path')?.getAttribute('d')?.length).toBeGreaterThan(500)
  })
})

describe('tasteRows', () => {
  it('recommends from the genres of what the profile watched, without repeating it', () => {
    const rows = tasteRows([
      { type: 'movie', id: 'a', name: 'Alien', watched: true },
      { type: 'movie', id: 'b', name: 'Outro Alien', watched: true },
      { type: 'series', id: 'c', name: 'Dark', watched: false },
    ], (_type, id) => ({ a: ['Ficção científica', 'Terror'], b: ['Ficção científica'], c: ['Mistério'] } as Record<string, string[]>)[id])
    expect(rows.map((row) => [row.title, row.type, row.genre])).toEqual([
      ['Porque você assistiu Alien', 'movie', 'Science Fiction'],
      // "b" so tem o mesmo genero: a segunda fileira vem da serie.
      ['Parecidos com Dark', 'series', 'Mystery'],
    ])
    expect(rows[0].exclude).toEqual(['movie:a', 'movie:b', 'series:c'])
  })
})
