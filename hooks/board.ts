// The board's rules, as pure functions: status, which items show, their order,
// and the actions (pin, Refresh, Freeze, Clear, undo). No I/O here.
import type { BoardState, Digest, Live, Status, Tile } from '../types'

export const BOARD_SIZE = 16
export const EMPTY_BOARD: BoardState = { pins: [], hidden: {}, floor: 0 }

/** With no live process, a turn left mid-way (or a question left open) counts as stopped after this long. */
const STALE_MS = 10 * 60 * 1000
/** A reply that asks the person something counts as Needs you for this long. */
const ASK_FOR_MS = 7 * 24 * 60 * 60 * 1000

export function statusOf(d: Digest, live: Live | undefined, now: number): Status {
  // The last turn ended by asking the person: a question, a decision, a merge or review.
  const asks = d.asksYou === true && d.endedWith === 'reply' && now - d.lastActivityMs < ASK_FOR_MS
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
  if (d.endedWith === 'error') return 'failed'
  if (d.endedWith === 'interrupted') return 'done' // the person stopped it on purpose
  if (d.endedWith === 'tool' || d.endedWith === 'user') {
    if (live) return 'done' // the session is open and idle: nothing left to do
    return isRecent ? 'working' : 'failed'
  }
  return asks ? 'needs-you' : 'done'
}

export function baseName(path: string | undefined): string {
  return (path ?? '').split(/[\\/]/).filter(Boolean).pop() ?? ''
}

export function toTile(d: Digest, live: Live | undefined, state: BoardState, now: number): Tile {
  return {
    id: d.id,
    source: d.isCloud ? 'cloud' : 'claude-code',
    sourceName: d.isCloud ? 'Cloud' : baseName(d.cwd ?? live?.cwd) || 'Claude Code',
    title: d.title || live?.name || 'Untitled session',
    status: statusOf(d, live, now),
    lastReply: d.lastReply,
    changedAt: Math.max(d.lastActivityMs, live?.updatedAt ?? 0),
    isPinned: state.pins.includes(d.id),
    question: d.question,
    ...(d.isScripted ? { isScripted: true } : {}),
  }
}

const STATUS_RANK: Record<Status, number> = { 'needs-you': 0, failed: 1, working: 2, waiting: 2, done: 3 }

/** Pinned first; then, in each part, what waits on the person, what failed, what runs, what is done; newest first. */
export function order(tiles: Tile[]): Tile[] {
  return [...tiles].sort((a, b) =>
    Number(b.isPinned) - Number(a.isPinned) || STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.changedAt - a.changedAt)
}

/** Always on the board, whatever its size: pinned, and anything that needs the person. */
const isKept = (t: Tile) => t.isPinned || t.status === 'needs-you'

/** Whether an item may be on the board at all, given Clear's floor and hides. */
function isEligible(t: Tile, state: BoardState): boolean {
  if (t.isPinned || state.added?.includes(t.id)) return true
  // A one-off run a program started (`claude -p`) is not the person's work: Add to board brings it back.
  if (t.isScripted) return false
  const hiddenAt = state.hidden[t.id]
  if (hiddenAt !== undefined) return t.status === 'needs-you' && t.changedAt > hiddenAt
  return t.changedAt > state.floor || (t.status === 'needs-you' && state.floor === 0)
}

/**
 * One item per Project thread. Each wake of a thread starts a new session with its own
 * transcript; the newest stands for the thread. Sessions outside a thread stay as they are.
 */
export function byThread(digests: Digest[]): Digest[] {
  const newest = new Map<string, Digest>()
  for (const d of digests) {
    if (!d.threadKey) continue
    const seen = newest.get(d.threadKey)
    if (!seen || d.lastActivityMs > seen.lastActivityMs) newest.set(d.threadKey, d)
  }
  return digests.filter(d => !d.threadKey || newest.get(d.threadKey) === d)
}

/** Every session id of the thread `id` belongs to; just `id` outside a thread. */
export function threadIds(digests: Digest[], id: string): string[] {
  const key = digests.find(d => d.id === id)?.threadKey
  return key ? digests.filter(d => d.threadKey === key).map(d => d.id) : [id]
}

export type Board = {
  tiles: Tile[]
  pinned: number
  newCount: number
  /** Items past the board's size, shown on asking ("Show N more"). */
  more: number
  /** Items Clear took off, newest first, for "Add to board". */
  hidden: Tile[]
}

/** What the board shows now. */
export function compose(
  state: BoardState,
  digests: Digest[],
  live: Live[],
  now: number,
  options: { showAll?: boolean } = {},
): Board {
  const liveById = new Map(live.map(l => [l.sessionId, l]))
  // A thread is pinned when any of its sessions is: a pin made on an earlier wake carries over.
  const pinnedThreads = new Set(digests.filter(d => d.threadKey && state.pins.includes(d.id)).map(d => d.threadKey))
  const shown = byThread(digests)
  const carried = shown.filter(d => d.threadKey && pinnedThreads.has(d.threadKey) && !state.pins.includes(d.id)).map(d => d.id)
  const pinState = carried.length ? { ...state, pins: [...state.pins, ...carried] } : state
  const hasContent = (d: Digest) =>
    pinState.pins.includes(d.id) || d.endedWith !== 'unknown' || d.lastReply !== '' || d.question !== undefined
  const all = order(shown.filter(hasContent).map(d => toTile(d, liveById.get(d.id), pinState, now)))
  const eligible = all.filter(t => isEligible(t, pinState))
  const hidden = all.filter(t => !isEligible(t, pinState)).sort((a, b) => b.changedAt - a.changedAt)

  let tiles: Tile[]
  let newCount = 0
  let more = 0
  if (state.frozen) {
    // A thread woken again after Freeze has a new session: the thread is still the one held.
    const threadOf = new Map(digests.filter(d => d.threadKey).map(d => [d.id, d.threadKey]))
    const heldThreads = new Set(state.frozen.ids.map(id => threadOf.get(id)).filter(Boolean))
    const held = new Set(state.frozen.ids)
    const added = new Set(state.added ?? [])
    // What "Add to board" put back shows too: the person asked for it by name.
    const isHeld = (id: string) => held.has(id) || added.has(id) || heldThreads.has(threadOf.get(id))
    tiles = eligible.filter(t => isKept(t) || isHeld(t.id))
    const shown = new Set(tiles.map(t => t.id))
    newCount = eligible.filter(t => !shown.has(t.id) && t.changedAt > state.frozen!.at).length
  } else {
    // Pinned and Needs you always show; the rest fill up to BOARD_SIZE, or all of them on asking.
    const rest = eligible.filter(t => !isKept(t))
    const room = options.showAll ? rest.length : Math.max(0, BOARD_SIZE - (eligible.length - rest.length))
    const shown = new Set([...eligible.filter(isKept), ...rest.slice(0, room)])
    tiles = eligible.filter(t => shown.has(t))
    more = rest.length - Math.min(room, rest.length)
  }
  return { tiles, pinned: tiles.filter(t => t.isPinned).length, newCount, more, hidden }
}

const withoutUndo = ({ undo: _undo, ...rest }: BoardState) => rest

/** Pin or unpin `id`. `group` is every id of its thread: unpinning lets go of all of them. */
export function togglePin(state: BoardState, id: string, group: string[] = [id]): BoardState {
  const isPinned = group.some(g => state.pins.includes(g))
  const pins = isPinned ? state.pins.filter(p => !group.includes(p)) : [id, ...state.pins]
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

/** Remove every tile but the pinned ones. `shown` is what the board shows now. */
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

/** "Add to board": put back an item Clear took off. It stays until the next Clear or Refresh. */
export function restore(state: BoardState, id: string): BoardState {
  const hidden = { ...state.hidden }
  delete hidden[id]
  const added = [id, ...(state.added ?? []).filter(a => a !== id)].slice(0, 500)
  return { ...state, hidden, added }
}

export function toggleFreeze(state: BoardState, shown: string[], now: number): BoardState {
  return { ...state, frozen: state.frozen ? undefined : { at: now, ids: shown } }
}

/** Undo the last Refresh or Clear; pins and Freeze changed since then stay as they are now. */
export function undo(state: BoardState): BoardState {
  if (!state.undo) return state
  const { before } = state.undo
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
    ...(Array.isArray(v.added) ? { added: v.added.filter(a => typeof a === 'string') } : {}),
  }
}
