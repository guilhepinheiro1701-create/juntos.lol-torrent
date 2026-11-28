import type { MediaRegion } from '../types'

const REGION_AHEAD_MS = 30_000
// The server's followBehindMs (internal/worker/remux.go) must not exceed
// this: a position it calls covered that no region here holds is a room that
// waits forever.
export const REGION_BEHIND_MS = 1_000

export function regionHolds(region: MediaRegion, ms: number): boolean {
  const end = region.startMs + region.producedMs + (region.growing ? REGION_AHEAD_MS : 0)
  return ms >= region.startMs - REGION_BEHIND_MS && ms <= end
}

/**
 * The region to load for a position: the one already loaded if it still
 * holds it, else the newest region that does, else the growing one when the
 * position is ahead of it (it will get there), else whatever is loaded.
 */
export function regionFor(regions: MediaRegion[], ms: number, current: number | null): number | null {
  if (regions.length === 0) return null
  const loaded = regions.find((r) => r.n === current)
  if (loaded && regionHolds(loaded, ms)) return loaded.n
  const holding = regions.filter((r) => regionHolds(r, ms))
  if (holding.length > 0) return holding.reduce((a, b) => (b.startMs > a.startMs ? b : a)).n
  const growing = regions.find((r) => r.growing)
  if (growing && ms >= growing.startMs - REGION_BEHIND_MS) return growing.n
  return loaded ? loaded.n : (growing ?? regions[regions.length - 1]).n
}

/**
 * The version that is allowed to rebuild the player. A region that is growing
 * or sealed republishes constantly with nothing to rebuild for, so only a room
 * with no region map reloads on the room's media version.
 */
export function reloadVersion(region: { growing?: boolean } | null, version: number | undefined): number {
  if (region) return 0
  return version ?? 0
}

