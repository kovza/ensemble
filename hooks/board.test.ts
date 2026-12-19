import { expect, test } from 'claude-code/testing'
import type { Digest, Filters, Live } from '../types'
import * as rules from './board'

const NOW = 1_800_000_000_000
const MIN = 60_000
const DAY = 24 * 60 * MIN

function digest(id: string, minutesAgo: number, extra: Partial<Digest> = {}): Digest {
  return {
    id,
    title: `Task ${id}`,
    titleFrom: 'prompt',
    cwd: '/work/demo',
    lastReply: 'All set.',
    lastActivityMs: NOW - minutesAgo * MIN,
    pending: 'none',
    endedWith: 'reply',
    hasBackgroundWork: false,
    isAwaitingPeer: false,
    asksYou: false,
    isTrivial: false,
    ...extra,
  }
}
const live = (sessionId: string, status: Live['status']): Live => ({ sessionId, status, updatedAt: 0 })
const ids = (b: rules.Board) => b.tiles.map(t => t.id)
/** Every lane open, so the tests see Done items too. */
const OPEN: Filters = { ...rules.NO_FILTERS, showDone: true, showOlder: true }
const all = (state = rules.EMPTY_BOARD, ds: Digest[], now = NOW, extra: Partial<Filters> = {}) =>
  rules.compose(state, ds, [], now, { filters: { ...OPEN, ...extra } })

test('status follows the live state, then how the transcript ends', async () => {
  expect(rules.statusOf(digest('a', 1), live('a', 'busy'), NOW)).toBe('working')
  expect(rules.statusOf(digest('a', 1), live('a', 'waiting'), NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 1, { pending: 'question' }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 1, { hasBackgroundWork: true }), live('a', 'busy'), NOW)).toBe('waiting')
  expect(rules.statusOf(digest('a', 1, { isAwaitingPeer: true, endedWith: 'tool' }), live('a', 'idle'), NOW)).toBe('waiting')
  expect(rules.statusOf(digest('a', 1, { isAwaitingPeer: true, endedWith: 'tool' }), undefined, NOW)).toBe('working')
  expect(rules.statusOf(digest('a', 1, { endedWith: 'error' }), undefined, NOW)).toBe('failed')
  expect(rules.statusOf(digest('a', 60, { endedWith: 'tool' }), undefined, NOW)).toBe('failed')
  expect(rules.statusOf(digest('a', 1), live('a', 'idle'), NOW)).toBe('done')
})

test('a reply that asks the person something needs them, for a week', async () => {
  const asks = { asksYou: true }
  expect(rules.statusOf(digest('a', 1, asks), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 3 * 24 * 60, asks), live('a', 'idle'), NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 8 * 24 * 60, asks), undefined, NOW)).toBe('done')
  // Still running: it is working, whatever its last reply said.
  expect(rules.statusOf(digest('a', 1, asks), live('a', 'busy'), NOW)).toBe('working')
  // A cloud session the remote list calls done, whose reply asks: Needs you.
  expect(rules.statusOf(digest('c', 1, { ...asks, isCloud: true, cloudStatus: 'done' }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('c', 1, { isCloud: true, cloudStatus: 'done' }), undefined, NOW)).toBe('done')
})

test('a stopped or failed turn is the person’s to look at, in the Needs you lane', async () => {
  const stopped = digest('a', 1, { endedWith: 'interrupted' })
  expect(rules.statusOf(stopped, live('a', 'idle'), NOW)).toBe('failed')
  expect(rules.toTile(stopped, undefined, rules.EMPTY_BOARD, NOW).isInterrupted).toBe(true)
  expect(rules.laneOf('failed')).toBe('needs-you')
  expect(rules.laneOf('waiting')).toBe('working')
})

test('lanes: Needs you, then Working, then Done; pinned first in each, then newest', async () => {
  const ds = [
    digest('d1', 1), digest('d2', 2), digest('dp', 9),
    digest('w1', 3, { endedWith: 'tool' }), digest('n1', 4, { asksYou: true }), digest('np', 30, { asksYou: true }),
  ]
  const state = { ...rules.EMPTY_BOARD, pins: ['dp', 'np'] }
  const b = all(state, ds)
  expect(b.needYou.map(t => t.id)).toEqual(['np', 'n1'])
  expect(b.working.map(t => t.id)).toEqual(['w1'])
  expect(b.done.map(t => t.id)).toEqual(['dp', 'd1', 'd2'])
  expect(ids(b)).toEqual(['np', 'n1', 'w1', 'dp', 'd1', 'd2'])
  expect(b.counts).toEqual({ needYou: 2, working: 1, done: 3 })
})

test('Done folds: closed by default, and items older than a day fold again', async () => {
  const ds = [digest('n', 1, { asksYou: true }), digest('d', 5), digest('old', 2 * 24 * 60)]
  const shut = rules.compose(rules.EMPTY_BOARD, ds, [], NOW)
  expect(ids(shut)).toEqual(['n'])
  expect(shut.counts.done).toBe(2)
  expect(shut.done.map(t => t.id)).toEqual(['d'])
  expect(shut.older.map(t => t.id)).toEqual(['old'])
  expect(ids(all(rules.EMPTY_BOARD, ds, NOW, { showOlder: false }))).toEqual(['n', 'd'])
  expect(ids(all(rules.EMPTY_BOARD, ds))).toEqual(['n', 'd', 'old'])
})

test('search, status and source filters narrow the board; counts ignore the status filter', async () => {
  const ds = [
    digest('a', 1, { title: 'Fix the login page' }), digest('b', 2, { lastReply: 'The LOGIN works now.' }),
    digest('c', 3, { title: 'Write docs', asksYou: true }), digest('k', 4, { isCloud: true, cloudStatus: 'working', title: 'Cloud login' }),
  ]
  expect(ids(all(rules.EMPTY_BOARD, ds, NOW, { query: 'login' })).sort()).toEqual(['a', 'b', 'k'])
  expect(ids(all(rules.EMPTY_BOARD, ds, NOW, { source: 'cloud' }))).toEqual(['k'])
  expect(ids(all(rules.EMPTY_BOARD, ds, NOW, { source: 'local' })).sort()).toEqual(['a', 'b', 'c'])
  const onlyDone = rules.compose(rules.EMPTY_BOARD, ds, [], NOW, { filters: { ...rules.NO_FILTERS, status: 'done' } })
  expect(ids(onlyDone).sort()).toEqual(['a', 'b']) // a Done filter opens the lane by itself
  expect(onlyDone.counts).toEqual({ needYou: 1, working: 1, done: 2 })
})

test('throwaway sessions and the board’s own session stay off', async () => {
  const ds = [digest('a', 1), digest('t', 2, { isTrivial: true }), digest('me', 0)]
  const b = rules.compose(rules.EMPTY_BOARD, ds, [], NOW, { selfId: 'me', filters: OPEN })
  expect(ids(b)).toEqual(['a'])
  expect(b.hiddenTrivial).toBe(1)
  const shown = rules.compose(rules.EMPTY_BOARD, ds, [], NOW, { selfId: 'me', filters: { ...OPEN, showTrivial: true } })
  expect(ids(shown)).toEqual(['a', 't'])
  expect(shown.hiddenTrivial).toBe(0)
  // One that needs the person, or that is pinned, is never noise.
  const asks = [digest('t', 2, { isTrivial: true, asksYou: true })]
  expect(ids(all(rules.EMPTY_BOARD, asks))).toEqual(['t'])
  expect(ids(all({ ...rules.EMPTY_BOARD, pins: ['t'] }, [digest('t', 2, { isTrivial: true })]))).toEqual(['t'])
})

test('Hide takes one tile off (unpinned), it returns when it needs you, and undo brings it back', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  let state = rules.togglePin(rules.EMPTY_BOARD, 'a')
  state = rules.hide(state, 'a', NOW)
  expect(state.pins).toEqual([])
  expect(ids(all(state, ds))).toEqual(['b'])
  const later = NOW + 5 * MIN
  expect(ids(all(state, [digest('a', -4, { asksYou: true }), digest('b', 4)], later))).toEqual(['a', 'b'])
  const back = rules.undo(rules.togglePin(state, 'b'))
  expect(back.hidden).toEqual({})
  expect(back.pins.sort()).toEqual(['a', 'b'])
  expect(ids(all(back, ds))).toEqual(['b', 'a']) // both pinned: newest first
})

test('undoing a second Hide puts the item back as the first one left it', async () => {
  // Hidden, back because it asked something, hidden again: undo restores the first hide.
  const twice = rules.hide(rules.hide(rules.EMPTY_BOARD, 'a', NOW), 'a', NOW + MIN)
  expect(rules.undo(twice).hidden).toEqual({ a: NOW })
  // Hidden by Hide all done, then by hand: the same.
  const cleared = rules.hide(rules.clear(rules.EMPTY_BOARD, ['x'], NOW), 'x', NOW + MIN)
  expect(rules.undo(cleared).hidden).toEqual({ x: NOW })
})

test('Hide all done keeps pins and live work, and a hidden item returns only when it asks something', async () => {
  const ds = [digest('a', 5), digest('b', 4), digest('p', 3), digest('w', 2, { endedWith: 'tool' }), digest('n', 6, { asksYou: true })]
  let state = rules.togglePin(rules.EMPTY_BOARD, 'p')
  state = rules.clear(state, all(state, ds).done.map(t => t.id), NOW)
  expect(ids(all(state, ds))).toEqual(['n', 'w', 'p'])

  // New activity alone does not bring 'a' back; a question does. A new session comes in.
  const later = NOW + 5 * MIN
  const next = [digest('a', -4), digest('b', -4, { pending: 'question' }), digest('p', 3), digest('nw', -4)]
  expect(ids(all(state, next, later)).sort()).toEqual(['b', 'nw', 'p'])
  // An older Done item that was not listed stays off too.
  expect(ids(all(state, [digest('older', 60)], later))).toEqual([])
})

test('Refresh refills and keeps pins; undo puts the board back', async () => {
  const ds = [digest('a', 5), digest('b', 4), digest('p', 3)]
  let state = rules.togglePin(rules.EMPTY_BOARD, 'p')
  state = rules.clear(state, ['a', 'b', 'p'], NOW)
  const cleared = state
  state = rules.refresh(state, ['p', 'b', 'a'], NOW)
  expect(ids(all(state, ds))).toEqual(['p', 'b', 'a'])
  expect(state.undo?.action).toBe('refresh')
  const back = rules.undo(state)
  expect(back.floor).toBe(cleared.floor)
  expect(back.hidden).toEqual(cleared.hidden)
})

test('Pause updates holds new items off the board, except ones that need you', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  let state = rules.toggleFreeze(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  const later = NOW + MIN
  const next = [...ds, digest('new', -1), digest('asks', -1, { pending: 'question' })]
  const b = all(state, next, later)
  expect(ids(b).sort()).toEqual(['a', 'asks', 'b'])
  expect(b.newCount).toBe(1)
  state = rules.toggleFreeze(state, [], later)
  expect(all(state, next, later).tiles.length).toBe(4)
})

test('Done lists at most DONE_MAX items', async () => {
  const many = Array.from({ length: rules.DONE_MAX + 5 }, (_, i) => digest(`s${i}`, i))
  const b = all(rules.EMPTY_BOARD, many)
  expect(b.counts.done).toBe(rules.DONE_MAX + 5) // the count is every one
  expect(b.done.length + b.older.length).toBe(rules.DONE_MAX)
})

test('ages read as people say them, long and short', async () => {
  expect(rules.ago(NOW - 10_000, NOW)).toBe('just now')
  expect(rules.ago(NOW - 5 * MIN, NOW)).toBe('5m ago')
  expect(rules.ago(NOW - 3 * 60 * MIN, NOW)).toBe('3h ago')
  expect(rules.ago(NOW - 2 * DAY, NOW)).toBe('2d ago')
  expect(rules.age(NOW - 10_000, NOW)).toBe('now')
  expect(rules.age(NOW - 3 * DAY, NOW)).toBe('3d')
})

test('a stored value of the wrong shape reads as an empty board', async () => {
  expect(rules.asBoard(undefined)).toEqual(rules.EMPTY_BOARD)
  expect(rules.asBoard({ pins: 'x', floor: 'y' })).toEqual(rules.EMPTY_BOARD)
})

test('a question left open in a closed session stops counting as Needs you', async () => {
  expect(rules.statusOf(digest('a', 1, { pending: 'question' }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 60, { pending: 'question' }), undefined, NOW)).toBe('done')
  expect(rules.statusOf(digest('a', 60, { pending: 'question' }), live('a', 'idle'), NOW)).toBe('needs-you')
})

test('undo keeps pins and Pause made after Hide all done', async () => {
  let state = rules.clear(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  state = rules.togglePin(state, 'c')
  state = rules.toggleFreeze(state, ['c'], NOW)
  const back = rules.undo(state)
  expect(back.pins).toEqual(['c'])
  expect(back.frozen?.ids).toEqual(['c'])
  expect(back.hidden).toEqual({})
  expect(back.floor).toBe(0)
})

test('a pinned item stays on the board even when its transcript reads empty', async () => {
  const empty = digest('p', 1, { endedWith: 'unknown', lastReply: '' })
  const state = rules.togglePin(rules.EMPTY_BOARD, 'p')
  expect(ids(all(state, [empty]))).toEqual(['p'])
  expect(ids(all(rules.EMPTY_BOARD, [empty]))).toEqual([])
})
