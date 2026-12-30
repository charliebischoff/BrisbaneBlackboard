import { Play } from '../types'
import { isDrawable } from './playback'

const STORAGE_KEY = 'playbook.plays.v1'

/**
 * Ceiling on stored plays. Enforced here rather than at a call site so every
 * save path hits it — there is more than one button that writes.
 */
export const MAX_PLAYS = 100

/**
 * Everything the rest of the app needs from persistence.
 * Swapping this module for a Supabase-backed one later (for cloud sync
 * across coaches/devices) shouldn't require touching any component —
 * just re-implement these four functions.
 */
export interface PlayStore {
  getAll(): Play[]
  save(play: Play): void
  remove(id: string): void
  clear(): void
}

/**
 * Where an unreadable list is set aside. The app carries on as if there were no
 * plays, and without this the next save would overwrite whatever could still be
 * rescued from it by hand.
 */
const UNREADABLE_KEY = 'playbook.plays.v1.unreadable'

function readAll(): Play[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // Plays are pulled up mid-game with no network, so a single bad record must
    // never cost the coach the whole list: anything that isn't a play-shaped
    // object is dropped rather than allowed to throw out of a read.
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is Play => !!p && typeof p === 'object' && typeof (p as Play).id === 'string',
    )
  } catch (err) {
    console.error('Failed to read plays from localStorage', err)
    try {
      if (raw && !localStorage.getItem(UNREADABLE_KEY)) localStorage.setItem(UNREADABLE_KEY, raw)
    } catch {
      // Storage is full or blocked; there is nowhere to put it.
    }
    return []
  }
}

function writeAll(plays: Play[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plays))
  } catch (err) {
    // Most likely quota exceeded. At ~2-5KB per play, 100 plays is a few
    // hundred KB — well under the 5-10MB localStorage limit in practice —
    // but surface the error rather than silently losing a save.
    console.error('Failed to write plays to localStorage', err)
    throw new Error('Could not save. Storage may be full: delete an old play and try again.')
  }
}

export const localPlayStore: PlayStore = {
  getAll() {
    // `updatedAt` is coerced rather than assumed: it's the only field the sort
    // touches, and a record saved by an older build may not carry one.
    return readAll().sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  },

  save(play: Play) {
    const plays = readAll()
    const idx = plays.findIndex((p) => p.id === play.id)
    if (idx >= 0) {
      // The editor stamps createdAt = updatedAt = now on every snapshot, so the
      // original creation date only survives if it's carried over here.
      plays[idx] = { ...play, createdAt: plays[idx].createdAt ?? play.createdAt }
    } else {
      if (plays.length >= MAX_PLAYS) {
        throw new Error(`You've hit the ${MAX_PLAYS}-play limit. Delete an old play to save a new one.`)
      }
      plays.push(play)
    }
    writeAll(plays)
  },

  remove(id: string) {
    const plays = readAll().filter((p) => p.id !== id)
    writeAll(plays)
  },

  clear() {
    localStorage.removeItem(STORAGE_KEY)
  },
}

/** The saved plays as a file's worth of text, for a backup or another device. */
export function exportPlays(): string {
  return JSON.stringify({ version: 1, plays: readAll() })
}

/**
 * Adds the plays in an exported file. Only ever adds: a play already here is left
 * as it is, so importing the same file twice is harmless. All or nothing, and
 * throws with something to tell the coach if it can't be done.
 */
export function importPlays(text: string): { added: number; skipped: number } {
  let found: unknown
  try {
    found = JSON.parse(text)?.plays
  } catch {
    // Not JSON at all; said below.
  }
  const usable = Array.isArray(found)
    ? (found as Play[]).filter((p) => !!p && typeof p === 'object' && typeof p.id === 'string' && isDrawable(p))
    : []
  if (usable.length === 0) throw new Error('No plays found in that file.')

  const plays = readAll()
  const ids = new Set(plays.map((p) => p.id))
  const before = plays.length
  for (const play of usable) {
    if (ids.has(play.id)) continue
    ids.add(play.id)
    plays.push(play)
  }
  const added = plays.length - before
  if (plays.length > MAX_PLAYS && added > 0) {
    throw new Error(
      `Nothing imported: that would make ${plays.length} plays, and the limit is ${MAX_PLAYS}. Delete some first.`,
    )
  }
  if (added > 0) writeAll(plays)
  return { added, skipped: usable.length - added }
}

const LAST_TAKE_KEY = 'playbook.lastTake.v1'
const DRAFT_KEY = 'playbook.recording.v1'

/** The most recent recording, kept whether or not the coach named it. */
export interface Take {
  play: Play
  /** True once it has also been saved to the gallery under a name. */
  saved: boolean
}

/**
 * One slot, overwritten by the next recording, so walking away without saving
 * costs nothing. Kept apart from the saved plays so an unnamed take never eats
 * into `MAX_PLAYS` or appears in the gallery as if it had been filed.
 */
export const lastTakeStore = {
  get(): Take | null {
    try {
      const take = JSON.parse(localStorage.getItem(LAST_TAKE_KEY) ?? 'null') as Take | null
      return take && take.play && typeof take.play === 'object' ? take : null
    } catch (err) {
      console.error('Failed to read the last recording', err)
      return null
    }
  },

  /** Never throws: the take is still in memory if this fails. Returns whether it was stored. */
  set(take: Take): boolean {
    const write = () => localStorage.setItem(LAST_TAKE_KEY, JSON.stringify(take))
    try {
      write()
      return true
    } catch {
      try {
        // Clearing the old one first makes room — and if even that isn't enough,
        // no recording is better than reopening the app to the wrong one.
        localStorage.removeItem(LAST_TAKE_KEY)
        write()
        return true
      } catch (err) {
        console.error('Failed to keep the last recording', err)
        return false
      }
    }
  },

  /** A recording still in progress, so that losing the app doesn't lose the play. */
  getDraft(): Play | null {
    try {
      const play = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Play | null
      return play && typeof play === 'object' ? play : null
    } catch {
      return null
    }
  },

  setDraft(play: Play | null): void {
    try {
      if (play) localStorage.setItem(DRAFT_KEY, JSON.stringify(play))
      else localStorage.removeItem(DRAFT_KEY)
    } catch (err) {
      console.error('Failed to keep the recording in progress', err)
    }
  },
}

/** "Play 7" — the first number not already taken, so Save works without typing. */
export function suggestPlayName(plays: Play[]): string {
  const taken = new Set(plays.map((p) => String(p.name).trim().toLowerCase()))
  let n = 1
  while (taken.has(`play ${n}`)) n++
  return `Play ${n}`
}

/** Alphabetical, with "Play 2" ahead of "Play 10". */
export function sortByName(plays: Play[]): Play[] {
  return [...plays].sort((a, b) =>
    String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' }),
  )
}
