import { expect, test } from 'claude-code/testing'
import type { Digest, Live } from '../types'
import * as rules from './board'

const NOW = 1_800_000_000_000
const MIN = 60_000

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
    ...extra,
  }
}
const live = (sessionId: string, status: Live['status']): Live => ({ sessionId, status, updatedAt: 0 })
const ids = (b: rules.Board) => b.tiles.map(t => t.id)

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

test('the board holds the latest 16, pinned first, then Needs you, then newest', async () => {
  const many = Array.from({ length: 20 }, (_, i) => digest(`s${i}`, i))
  many.push(digest('ask', 5, { pending: 'question' }))
  const state = { ...rules.EMPTY_BOARD, pins: ['s19'] }
  const b = rules.compose(state, many, [], NOW)
  expect(b.tiles.length).toBe(16)
  expect(ids(b).slice(0, 3)).toEqual(['s19', 'ask', 's0'])
  expect(b.pinned).toBe(1)
})

test('Clear keeps pins, and a cleared item returns only when it asks something', async () => {
  const ds = [digest('a', 5), digest('b', 4), digest('p', 3)]
  let state = rules.togglePin(rules.EMPTY_BOARD, 'p')
  const shown = ids(rules.compose(state, ds, [], NOW))
  state = rules.clear(state, shown, NOW)
  expect(ids(rules.compose(state, ds, [], NOW))).toEqual(['p'])

  // New activity alone does not bring 'a' back; a question does. A new session comes in.
  const later = NOW + 5 * MIN
  const next = [digest('a', -4), digest('b', -4, { pending: 'question' }), digest('p', 3), digest('n', -4)]
  expect(ids(rules.compose(state, next, [], later)).sort()).toEqual(['b', 'n', 'p'])
})

test('Refresh refills and keeps pins; undo puts the board back', async () => {
  const ds = [digest('a', 5), digest('b', 4), digest('p', 3)]
  let state = rules.togglePin(rules.EMPTY_BOARD, 'p')
  state = rules.clear(state, ['a', 'b', 'p'], NOW)
  const cleared = state
  state = rules.refresh(state, ['p', 'b', 'a'], NOW)
  expect(ids(rules.compose(state, ds, [], NOW))).toEqual(['p', 'b', 'a'])
  expect(state.undo?.action).toBe('refresh')
  const back = rules.undo(state)
  expect(back.floor).toBe(cleared.floor)
  expect(back.hidden).toEqual(cleared.hidden)
})

test('Freeze holds new items off the board, except ones that need you', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  let state = rules.toggleFreeze(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  const later = NOW + MIN
  const next = [...ds, digest('new', -1), digest('asks', -1, { pending: 'question' })]
  const b = rules.compose(state, next, [], later)
  expect(ids(b).sort()).toEqual(['a', 'asks', 'b'])
  expect(b.newCount).toBe(1)
  state = rules.toggleFreeze(state, [], later)
  expect(rules.compose(state, next, [], later).tiles.length).toBe(4)
})

test('ages read as people say them', async () => {
  expect(rules.ago(NOW - 10_000, NOW)).toBe('just now')
  expect(rules.ago(NOW - 5 * MIN, NOW)).toBe('5m ago')
  expect(rules.ago(NOW - 3 * 60 * MIN, NOW)).toBe('3h ago')
  expect(rules.ago(NOW - 2 * 24 * 60 * MIN, NOW)).toBe('2d ago')
})

test('a stored value of the wrong shape reads as an empty board', async () => {
  expect(rules.asBoard(undefined)).toEqual(rules.EMPTY_BOARD)
  expect(rules.asBoard({ pins: 'x', floor: 'y' })).toEqual(rules.EMPTY_BOARD)
})

test('a question left open in a closed session stops counting as Needs you', async () => {
  expect(rules.statusOf(digest('a', 1, { pending: 'question' }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 60, { pending: 'question' }), undefined, NOW)).toBe('done')
  expect(rules.statusOf(digest('a', 60, { pending: 'question' }), live('a', 'idle'), NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 1, { endedWith: 'interrupted' }), live('a', 'idle'), NOW)).toBe('done')
})

test('undo keeps pins and Freeze made after the Clear', async () => {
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
  expect(ids(rules.compose(state, [empty], [], NOW))).toEqual(['p'])
  expect(ids(rules.compose(rules.EMPTY_BOARD, [empty], [], NOW))).toEqual([])
})
