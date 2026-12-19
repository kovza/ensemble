// The board's rules, as pure functions: status, which items show, their order,
// and the actions (pin, Refresh, Freeze, Clear, undo). No I/O here.
import type { BoardState, Digest, Filters, Live, Status, Tile } from '../types'

export const BOARD_SIZE = 16
/** Most Done items the board lists, recent and older together. */
export const DONE_MAX = 40
export const EMPTY_BOARD: BoardState = { pins: [], hidden: {}, floor: 0 }
export const NO_FILTERS: Filters = {
  query: '', status: '', source: '', showDone: false, showOlder: false, showTrivial: false, isPresenting: false,
  isMenuOpen: false,
}

/** With no live process, a turn left mid-way (or a question left open) counts as stopped after this long. */
const STALE_MS = 10 * 60 * 1000
/** A reply that asked the person something needs them for this long; after that it has gone quiet. */
const ASK_FOR_MS = 7 * 24 * 60 * 60 * 1000
/** Done items older than this fold under "older". */
export const DAY_MS = 24 * 60 * 60 * 1000

export function statusOf(d: Digest, live: Live | undefined, now: number): Status {
  const asks = d.asksYou && d.endedWith === 'reply' && now - d.lastActivityMs < ASK_FOR_MS
  if (d.cloudStatus) {
    if (d.pending !== 'none') return 'needs-you'
    return d.cloudStatus === 'done' && asks ? 'needs-you' : d.cloudStatus
  }
  const isRecent = now - d.lastActivityMs < STALE_MS
  if (live?.status === 'waiting') return 'needs-you'
  // A question or plan left open counts while its session is open, or was just closed.
  // A session closed with one open was ended by the person: Done, as an interrupt is.
  if (d.pending !== 'none') return live || isRecent ? 'needs-you' : 'done'
  if (live?.status === 'busy') {
    // Busy after the reply was given means background agents are still running.
    return d.endedWith === 'reply' && d.hasBackgroundWork ? 'waiting' : 'working'
  }
  // An open, idle session whose last act was messaging another session waits on its answer.
  // A closed session waits on nobody, whatever its last turn said.
  if (live && d.isAwaitingPeer && d.endedWith !== 'reply') return 'waiting'
  // An error, or a turn the person stopped: unfinished, so it is theirs to look at (drawn as Stopped).
  if (d.endedWith === 'error' || d.endedWith === 'interrupted') return 'failed'
  if (d.endedWith === 'tool' || d.endedWith === 'user') {
    if (live) return 'done' // the session is open and idle: nothing left to do
    return isRecent ? 'working' : 'failed'
  }
  // The last turn ended by asking the person something: a question, a decision, a merge.
  return asks ? 'needs-you' : 'done'
}

/** The three lanes of the board: what needs the person (Failed too), what runs, what is done. */
export type Lane = 'needs-you' | 'working' | 'done'
export function laneOf(s: Status): Lane {
  if (s === 'needs-you' || s === 'failed') return 'needs-you'
  return s === 'working' || s === 'waiting' ? 'working' : 'done'
}

export function baseName(path: string | undefined): string {
  return (path ?? '').split(/[\\/]/).filter(Boolean).pop() ?? ''
}

/** The name a tile carries for where it runs: its project folder, or Cloud. */
export function sourceNameOf(d: Digest, live: Live | undefined): string {
  return d.isCloud ? 'Cloud' : baseName(d.cwd ?? live?.cwd) || 'Claude Code'
}

export function toTile(d: Digest, live: Live | undefined, state: BoardState, now: number): Tile {
  return {
    id: d.id,
    source: d.isCloud ? 'cloud' : 'claude-code',
    sourceName: sourceNameOf(d, live),
    title: d.title || live?.name || 'Untitled session',
    status: statusOf(d, live, now),
    lastReply: d.lastReply,
    changedAt: Math.max(d.lastActivityMs, live?.updatedAt ?? 0),
    isPinned: state.pins.includes(d.id),
    question: d.question,
    isInterrupted: d.endedWith === 'interrupted',
    isTrivial: d.isTrivial === true,
  }
}

const LANE_RANK: Record<Lane, number> = { 'needs-you': 0, working: 1, done: 2 }

/** By lane (Needs you, Working, Done), pinned first in each, then newest activity. */
export function order(tiles: Tile[]): Tile[] {
  return [...tiles].sort((a, b) =>
    LANE_RANK[laneOf(a.status)] - LANE_RANK[laneOf(b.status)] ||
    Number(b.isPinned) - Number(a.isPinned) ||
    b.changedAt - a.changedAt)
}

/**
 * Whether an item may be on the board at all. A hidden one returns only if it
 * later needs the person; "Hide all done" keeps older Done items off, never live work.
 */
function isEligible(t: Tile, state: BoardState): boolean {
  if (t.isPinned) return true
  const hiddenAt = state.hidden[t.id]
  if (hiddenAt !== undefined) return t.status === 'needs-you' && t.changedAt > hiddenAt
  return laneOf(t.status) !== 'done' || t.changedAt > state.floor
}

export type Board = {
  /** Everything shown, lane by lane (Done as listed only while open). */
  tiles: Tile[]
  needYou: Tile[]
  working: Tile[]
  /** Done in the last day, and older Done items, newest first. */
  done: Tile[]
  older: Tile[]
  /** Counts for the status line, before the status filter (search and source apply). */
  counts: { needYou: number; working: number; done: number }
  /** Throwaway sessions left off (shown when the person asks). */
  hiddenTrivial: number
  pinned: number
  newCount: number
}

function matches(t: Tile, f: Filters): boolean {
  if (f.source === 'local' && t.source !== 'claude-code') return false
  if (f.source === 'cloud' && t.source !== 'cloud') return false
  const q = f.query.trim().toLowerCase()
  if (!q) return true
  return [t.title, t.sourceName, t.lastReply].some(text => text.toLowerCase().includes(q))
}

/**
 * What the board shows now. `selfId` is the session the board is drawn in,
 * left off its own board.
 */
export function compose(
  state: BoardState,
  digests: Digest[],
  live: Live[],
  now: number,
  options: { selfId?: string; filters?: Filters } = {},
): Board {
  const f = options.filters ?? NO_FILTERS
  const liveById = new Map(live.map(l => [l.sessionId, l]))
  const hasContent = (d: Digest) =>
    state.pins.includes(d.id) || d.endedWith !== 'unknown' || d.lastReply !== '' || d.question !== undefined
  const all = order(digests
    .filter(d => d.id !== options.selfId && hasContent(d))
    .map(d => toTile(d, liveById.get(d.id), state, now)))
  let eligible = all.filter(t => isEligible(t, state))

  let newCount = 0
  if (state.frozen) {
    const held = new Set(state.frozen.ids)
    const kept = eligible.filter(t => t.isPinned || laneOf(t.status) === 'needs-you' || held.has(t.id))
    const shown = new Set(kept.map(t => t.id))
    newCount = eligible.filter(t => !shown.has(t.id) && t.changedAt > state.frozen!.at).length
    eligible = kept
  }

  // Throwaway sessions stay off unless pinned, asked for, or needing the person.
  const isNoise = (t: Tile) => t.isTrivial && !t.isPinned && laneOf(t.status) !== 'needs-you'
  const hiddenTrivial = f.showTrivial ? 0 : eligible.filter(isNoise).length
  const found = eligible.filter(t => (f.showTrivial || !isNoise(t)) && matches(t, f))

  const lane = (l: Lane) => found.filter(t => laneOf(t.status) === l)
  const everyDone = lane('done')
  const allDone = everyDone.slice(0, DONE_MAX)
  // The count is every Done item, though the lane lists only the newest DONE_MAX.
  const counts = { needYou: lane('needs-you').length, working: lane('working').length, done: everyDone.length }
  const shows = (l: Lane) => f.status === '' || f.status === l
  const needYou = shows('needs-you') ? lane('needs-you') : []
  const working = shows('working') ? lane('working') : []
  const anyDone = shows('done') ? allDone : []
  const done = anyDone.filter(t => t.isPinned || now - t.changedAt < DAY_MS)
  const older = anyDone.filter(t => !t.isPinned && now - t.changedAt >= DAY_MS)
  // A status filter of Done opens the lane by itself.
  const isDoneOpen = f.showDone || f.status === 'done'
  const tiles = [...needYou, ...working, ...(isDoneOpen ? [...done, ...(f.showOlder ? older : [])] : [])]
  return { tiles, needYou, working, done, older, counts, hiddenTrivial, pinned: tiles.filter(t => t.isPinned).length, newCount }
}

const withoutUndo = ({ undo: _undo, ...rest }: BoardState) => rest

export function togglePin(state: BoardState, id: string): BoardState {
  const pins = state.pins.includes(id) ? state.pins.filter(p => p !== id) : [id, ...state.pins]
  const hidden = { ...state.hidden }
  delete hidden[id]
  return { ...state, pins, hidden }
}

/** Refill with the latest items; pins stay. `latest` is every item, newest first. */
export function refresh(state: BoardState, latest: string[], now: number): BoardState {
  const ids = latest.filter(id => !state.pins.includes(id)).slice(0, BOARD_SIZE)
  return {
    pins: state.pins,
    hidden: {},
    floor: 0,
    frozen: state.frozen ? { at: now, ids } : undefined,
    undo: { action: 'refresh', at: now, before: withoutUndo(state) },
  }
}

/**
 * "Hide all done": take the Done items off, pinned ones aside; a later Done item
 * still shows. `shown` is every Done item the board lists now.
 */
export function clear(state: BoardState, shown: string[], now: number): BoardState {
  const hidden = { ...state.hidden }
  for (const id of shown) if (!state.pins.includes(id)) hidden[id] = now
  return {
    pins: state.pins,
    hidden: prune(hidden),
    floor: now,
    frozen: state.frozen ? { at: state.frozen.at, ids: [] } : undefined,
    undo: { action: 'clear', at: now, before: withoutUndo(state) },
  }
}

/** Hide one tile (unpinning it); it returns only if it later needs the person. */
export function hide(state: BoardState, id: string, now: number): BoardState {
  return {
    ...state,
    pins: state.pins.filter(p => p !== id),
    hidden: prune({ ...state.hidden, [id]: now }),
    undo: { action: 'hide', at: now, before: withoutUndo(state) },
  }
}

export function toggleFreeze(state: BoardState, shown: string[], now: number): BoardState {
  return { ...state, frozen: state.frozen ? undefined : { at: now, ids: shown } }
}

/** Undo the last Refresh, Clear or Hide; pins and Freeze changed since then stay as they are now (a hide's unpin is undone too). */
export function undo(state: BoardState): BoardState {
  if (!state.undo) return state
  const { before } = state.undo
  if (state.undo.action === 'hide') {
    // The hidden item comes back as it was before (hidden earlier, or not at all), pinned again
    // if it was; everything else stays as it is now.
    const back = Object.keys(state.hidden).filter(id => before.hidden[id] !== state.hidden[id])
    const hidden = { ...state.hidden }
    for (const id of back) {
      const earlier = before.hidden[id]
      if (earlier === undefined) delete hidden[id]
      else hidden[id] = earlier
    }
    const repinned = back.filter(id => before.pins.includes(id) && !state.pins.includes(id))
    return { ...withoutUndo(state), hidden, pins: [...repinned, ...state.pins] }
  }
  // Freeze turned on again after the action stays as it is now.
  const isNewer = state.frozen !== undefined && state.frozen.at > state.undo.at
  const frozen = state.frozen ? (isNewer ? state.frozen : (before.frozen ?? state.frozen)) : undefined
  return { ...before, pins: state.pins, frozen }
}

/** Keep the hidden list bounded: the newest 500 entries. */
function prune(hidden: Record<string, number>): Record<string, number> {
  const entries = Object.entries(hidden)
  if (entries.length <= 500) return hidden
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 500))
}

/** "now", "5m", "3h", "2d": the short age a tile's header row carries. */
export function age(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 45) return 'now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.round(h / 24)}d`
}

/** "just now", "5m ago", "3h ago", "2d ago". */
export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

/** Normalise a stored value that an older version may have written differently. */
export function asBoard(value: unknown): BoardState {
  const v = (value ?? {}) as Partial<BoardState>
  return {
    pins: Array.isArray(v.pins) ? v.pins.filter(p => typeof p === 'string') : [],
    hidden: v.hidden && typeof v.hidden === 'object' ? v.hidden : {},
    floor: typeof v.floor === 'number' ? v.floor : 0,
    frozen: v.frozen && Array.isArray(v.frozen.ids) ? v.frozen : undefined,
    undo: v.undo,
  }
}
