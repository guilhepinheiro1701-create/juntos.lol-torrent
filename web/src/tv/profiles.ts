import { useSyncExternalStore } from 'react'
import { setProfileScope } from '../profileScope'

/**
 * Os perfis desta TV: nome, avatar pronto ou foto (enviada pelo celular e
 * guardada no servidor) e, por perfil, o "Continuar assistindo", a "Minha
 * lista" e as recomendacoes que saem deles (profileScope.ts).
 *
 * Na primeira vez, o que ja havia na TV vira o perfil "Principal": ele usa as
 * chaves antigas, entao nada e copiado nem apagado.
 */
export interface Profile {
  id: string
  name: string
  /** Um dos avatares prontos (avatars.tsx). */
  avatar: string
  /** A foto enviada pelo celular, no servidor (/profile-photos/...). */
  photo?: string
}

interface Stored {
  profiles: Profile[]
  /** O ultimo escolhido: vem marcado na tela de perfis. */
  last?: string
}

const KEY = 'ss.tv.profiles.v1'
/** Escolhido nesta abertura do app: recarregar a pagina nao pergunta de novo. */
const SESSION = 'ss.tv.profile.session'
export const MAIN_ID = 'main'
export const MAX_PROFILES = 6
export const NAME_MAX = 16
const PHOTO = /^\/profile-photos\/[a-f0-9]{32}\.jpg$/
const ID = /^[a-z0-9]{1,16}$/

const DEFAULT: Stored = { profiles: [{ id: MAIN_ID, name: 'Principal', avatar: 'p1' }], last: MAIN_ID }

function clean(raw: unknown): Stored | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as { profiles?: unknown; last?: unknown }
  if (!Array.isArray(value.profiles)) return null
  const profiles: Profile[] = []
  for (const item of value.profiles) {
    if (typeof item !== 'object' || item === null) continue
    const p = item as Record<string, unknown>
    if (typeof p.id !== 'string' || !ID.test(p.id) || typeof p.name !== 'string' || typeof p.avatar !== 'string') continue
    if (profiles.some((other) => other.id === p.id)) continue
    profiles.push({
      id: p.id,
      name: p.name.slice(0, NAME_MAX),
      avatar: p.avatar,
      ...(typeof p.photo === 'string' && PHOTO.test(p.photo) ? { photo: p.photo } : {}),
    })
  }
  // O Principal nunca some: e dono das chaves antigas.
  if (!profiles.some((p) => p.id === MAIN_ID)) profiles.unshift(DEFAULT.profiles[0])
  return { profiles: profiles.slice(0, MAX_PROFILES), last: typeof value.last === 'string' ? value.last : undefined }
}

let cache: Stored | null = null
const listeners = new Set<() => void>()

export function readProfiles(): Stored {
  if (cache) return cache
  try {
    cache = clean(JSON.parse(localStorage.getItem(KEY) ?? 'null')) ?? DEFAULT
  } catch {
    cache = DEFAULT
  }
  return cache
}

function write(next: Stored): void {
  cache = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch {}
  listeners.forEach((listener) => listener())
}

export function subscribeProfiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useProfiles(): Stored {
  return useSyncExternalStore(subscribeProfiles, readProfiles)
}

/** As chaves de cada perfil (o Principal usa as antigas, sem sufixo). */
export function scopeOf(id: string): string {
  return id === MAIN_ID ? '' : id
}

let current: string | null = null
export function currentProfile(): Profile | null {
  return readProfiles().profiles.find((p) => p.id === current) ?? null
}

/** Passa a usar o perfil: as listas lidas daqui em diante sao as dele. */
export function selectProfile(id: string): void {
  const stored = readProfiles()
  if (!stored.profiles.some((p) => p.id === id)) return
  current = id
  setProfileScope(scopeOf(id))
  try { sessionStorage.setItem(SESSION, id) } catch {}
  write({ ...stored, last: id })
}

/** O perfil ja escolhido nesta abertura (a pagina recarregou sozinha). */
export function sessionProfile(): string | null {
  try {
    const id = sessionStorage.getItem(SESSION)
    return id && readProfiles().profiles.some((p) => p.id === id) ? id : null
  } catch {
    return null
  }
}

/** Esquece a escolha desta abertura: a tela de perfis aparece de novo. */
export function leaveProfile(): void {
  current = null
  try { sessionStorage.removeItem(SESSION) } catch {}
}

function newId(taken: Profile[]): string {
  for (;;) {
    const id = Math.random().toString(36).slice(2, 10)
    if (id && id !== MAIN_ID && !taken.some((p) => p.id === id)) return id
  }
}

export function saveProfile(profile: Omit<Profile, 'id'> & { id?: string }): Profile | null {
  const stored = readProfiles()
  const name = profile.name.trim().slice(0, NAME_MAX)
  if (!name) return null
  if (profile.id) {
    const updated = { ...profile, id: profile.id, name }
    write({ ...stored, profiles: stored.profiles.map((p) => (p.id === profile.id ? updated : p)) })
    return updated
  }
  if (stored.profiles.length >= MAX_PROFILES) return null
  const created = { ...profile, id: newId(stored.profiles), name }
  write({ ...stored, profiles: [...stored.profiles, created] })
  return created
}

/** Apaga um perfil e o que ele guardava. O Principal nao pode ser apagado. */
export function removeProfile(id: string): void {
  if (id === MAIN_ID) return
  const stored = readProfiles()
  try {
    const suffix = `@${scopeOf(id)}`
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    for (const key of keys) if (key.endsWith(suffix)) localStorage.removeItem(key)
  } catch {}
  write({ profiles: stored.profiles.filter((p) => p.id !== id), last: stored.last === id ? MAIN_ID : stored.last })
}

/** So para os testes. */
export function resetProfilesForTest(): void {
  cache = null
  current = null
  setProfileScope('')
}
