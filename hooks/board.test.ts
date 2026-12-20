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

test('a Project thread woken several times shows as one tile: its newest session', async () => {
  const ds = [
    digest('t1', 50, { threadKey: 'k' }),
    digest('t2', 5, { threadKey: 'k', lastReply: 'Latest wake.' }),
    digest('t3', 30, { threadKey: 'k' }),
    digest('other', 10, { threadKey: 'j' }),
    digest('solo', 20),
  ]
  const b = rules.compose(rules.EMPTY_BOARD, ds, [], NOW)
  expect(ids(b)).toEqual(['t2', 'other', 'solo'])
  expect(b.tiles[0]!.lastReply).toBe('Latest wake.')
  expect(rules.threadIds(ds, 't3').sort()).toEqual(['t1', 't2', 't3'])
  expect(rules.threadIds(ds, 'solo')).toEqual(['solo'])
})

test('a pin made on an earlier wake carries to the thread, and unpinning lets go of every wake', async () => {
  const ds = [digest('t1', 50, { threadKey: 'k' }), digest('t2', 5, { threadKey: 'k' }), digest('solo', 1)]
  const pinned = rules.togglePin(rules.EMPTY_BOARD, 't1')
  const b = rules.compose(pinned, ds, [], NOW)
  expect(ids(b)).toEqual(['t2', 'solo'])
  expect(b.tiles[0]!.isPinned).toBe(true)
  expect(b.pinned).toBe(1)
  // The tile is t2's; unpinning it with its thread's ids clears the pin set on t1 too.
  const unpinned = rules.togglePin(pinned, 't2', rules.threadIds(ds, 't2'))
  expect(unpinned.pins).toEqual([])
  expect(rules.compose(unpinned, ds, [], NOW).tiles[0]!.isPinned).toBe(false)
})

test('Pause keeps holding a thread woken again: its new session stands in for the held one', async () => {
  const before = [digest('t1', 50, { threadKey: 'k' }), digest('solo', 40)]
  const state = rules.toggleFreeze(rules.EMPTY_BOARD, ['t1', 'solo'], NOW - 30 * MIN)
  const after = [...before, digest('t2', 5, { threadKey: 'k' }), digest('fresh', 2)]
  const b = rules.compose(state, after, [], NOW)
  expect(ids(b)).toEqual(['t2', 'solo'])
  expect(b.newCount).toBe(1) // fresh
})

test('a reply that asks the person something is Needs you for a week, then Done', async () => {
  expect(rules.statusOf(digest('a', 1, { asksYou: true }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('a', 8 * 24 * 60, { asksYou: true }), undefined, NOW)).toBe('done')
  // Only when the turn ended on that reply; a running turn is still Working.
  expect(rules.statusOf(digest('a', 1, { asksYou: true }), live('a', 'busy'), NOW)).toBe('working')
  expect(rules.statusOf(digest('a', 1, { asksYou: true, endedWith: 'tool' }), undefined, NOW)).toBe('working')
  // A cloud session done with a reply that asks.
  expect(rules.statusOf(digest('c', 1, { asksYou: true, isCloud: true, cloudStatus: 'done' }), undefined, NOW)).toBe('needs-you')
  expect(rules.statusOf(digest('c', 1, { isCloud: true, cloudStatus: 'done' }), undefined, NOW)).toBe('done')
})

test('order: pinned first; then Needs you, Failed, Working, Done; newest first in each', async () => {
  const ds = [
    digest('done-new', 1),
    digest('working', 3, { endedWith: 'tool' }),
    digest('asks-old', 9, { asksYou: true }),
    digest('failed', 4, { endedWith: 'error' }),
    digest('asks-new', 2, { asksYou: true }),
    digest('done-old', 5),
    digest('pin-done', 6),
    digest('pin-asks', 7, { asksYou: true }),
  ]
  const state = rules.togglePin(rules.togglePin(rules.EMPTY_BOARD, 'pin-done'), 'pin-asks')
  expect(ids(rules.compose(state, ds, [], NOW))).toEqual([
    'pin-asks', 'pin-done', 'asks-new', 'asks-old', 'failed', 'working', 'done-new', 'done-old',
  ])
})

test('past the board size the rest wait behind Show N more; pinned and Needs you always show', async () => {
  const many = Array.from({ length: 20 }, (_, i) => digest(`s${i}`, i + 1))
  many.push(digest('ask', 30, { asksYou: true }))
  const b = rules.compose(rules.EMPTY_BOARD, many, [], NOW)
  expect(b.tiles.length).toBe(rules.BOARD_SIZE)
  expect(b.tiles[0]!.id).toBe('ask')
  expect(b.more).toBe(21 - rules.BOARD_SIZE)
  const all = rules.compose(rules.EMPTY_BOARD, many, [], NOW, { showAll: true })
  expect(all.tiles.length).toBe(21)
  expect(all.more).toBe(0)
})

test('Add to board puts back what Clear took off, until the next Clear or Refresh', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  const cleared = rules.clear(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  const off = rules.compose(cleared, ds, [], NOW)
  expect(ids(off)).toEqual([])
  expect(off.hidden.map(t => t.id)).toEqual(['b', 'a'])
  const back = rules.restore(cleared, 'a')
  const on = rules.compose(back, ds, [], NOW)
  expect(ids(on)).toEqual(['a'])
  expect(on.hidden.map(t => t.id)).toEqual(['b'])
  expect(rules.asBoard(JSON.parse(JSON.stringify(back))).added).toEqual(['a'])
  expect(rules.clear(back, ['a'], NOW + 1).added).toBeUndefined()
  expect(rules.refresh(back, ['a', 'b'], NOW + 1).added).toBeUndefined()
})

test('Add to board shows under Freeze, and Undo of the next Clear brings it back', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  const frozen = rules.toggleFreeze(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  const cleared = rules.clear(frozen, ['a', 'b'], NOW)
  expect(ids(rules.compose(cleared, ds, [], NOW))).toEqual([])
  const back = rules.restore(cleared, 'b')
  const on = rules.compose(back, ds, [], NOW, { showAll: true })
  expect(ids(on)).toEqual(['b'])
  expect(on.more).toBe(0)
  const again = rules.clear(back, ['b'], NOW + 1)
  expect(again.added).toBeUndefined()
  expect(rules.undo(again).added).toEqual(['b'])
})

test('a one-off run a program started stays off the board unless pinned or added back', async () => {
  const ds = [digest('a', 2), digest('p', 1, { isScripted: true, pending: 'question' })]
  const b = rules.compose(rules.EMPTY_BOARD, ds, [], NOW)
  expect(ids(b)).toEqual(['a'])
  expect(b.hidden.map(t => t.id)).toEqual(['p'])
  expect(ids(rules.compose(rules.togglePin(rules.EMPTY_BOARD, 'p'), ds, [], NOW))).toContain('p')
  expect(ids(rules.compose(rules.restore(rules.EMPTY_BOARD, 'p'), ds, [], NOW))).toContain('p')
})

test('a tile closed with its × stays off through Refresh and Clear, and comes back on a new reply', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  let state = rules.remove(rules.EMPTY_BOARD, 'a', NOW)
  expect(ids(rules.compose(state, ds, [], NOW))).toEqual(['b'])
  expect(rules.compose(state, ds, [], NOW).hidden.map(t => t.id)).toEqual(['a'])
  expect(state.undo?.action).toBe('remove')
  state = rules.refresh(state, ['a', 'b'], NOW + 1)
  expect(ids(rules.compose(state, ds, [], NOW + 1))).toEqual(['b'])
  state = rules.clear(state, ['b'], NOW + 2)
  expect(state.removed?.a).toBe(NOW)
  // A reply after it was closed brings it back.
  const later = [digest('a', -1, { lastReplyMs: NOW + MIN }), digest('b', 4)]
  expect(ids(rules.compose(rules.remove(rules.EMPTY_BOARD, 'a', NOW), later, [], NOW + MIN))).toEqual(['a', 'b'])
  // So does Put back, and the stored form survives a reload.
  const back = rules.restore(rules.remove(rules.EMPTY_BOARD, 'a', NOW), 'a')
  expect(ids(rules.compose(rules.asBoard(JSON.parse(JSON.stringify(back))), ds, [], NOW))).toEqual(['b', 'a'])
  expect(rules.asBoard(JSON.parse(JSON.stringify(rules.remove(rules.EMPTY_BOARD, 'a', NOW)))).removed).toEqual({ a: NOW })
})

test('a closed tile returns on a new reply or when it needs you, not on a status update', async () => {
  const ds = [digest('a', 5, { lastReplyMs: NOW - 5 * MIN }), digest('b', 4)]
  const closed = rules.remove(rules.EMPTY_BOARD, 'a', NOW)
  // The live state was rewritten after the close: still off.
  expect(ids(rules.compose(closed, ds, [live('a', 'idle')].map(l => ({ ...l, updatedAt: NOW + MIN })), NOW + MIN))).toEqual(['b'])
  // A new row that is not a reply (a title, a tool call): still off.
  const busy = [digest('a', -1, { lastReplyMs: NOW - 5 * MIN }), digest('b', 4)]
  expect(ids(rules.compose(closed, busy, [], NOW + MIN))).toEqual(['b'])
  // A new reply: back.
  const replied = [digest('a', -1, { lastReplyMs: NOW + MIN }), digest('b', 4)]
  expect(ids(rules.compose(closed, replied, [], NOW + 2 * MIN))).toEqual(['a', 'b'])
  // A question waiting on the person: back.
  const asks = [digest('a', -1, { lastReplyMs: NOW - 5 * MIN, pending: 'question' }), digest('b', 4)]
  expect(ids(rules.compose(closed, asks, [], NOW + 2 * MIN))).toContain('a')
  // Waiting on a permission prompt when closed: a rewrite of the live file does not bring it back.
  const waiting = rules.compose(closed, ds, [{ ...live('a', 'waiting'), updatedAt: NOW + MIN }], NOW + MIN)
  expect(ids(waiting)).toEqual(['b'])
  // No reply yet: a tool call alone does not bring it back.
  const quiet = [digest('a', -1, { lastReply: '', endedWith: 'tool' }), digest('b', 4)]
  expect(ids(rules.compose(closed, quiet, [], NOW + MIN))).toEqual(['b'])
  // A reply time ahead of this clock: only a later reply counts.
  const ahead = rules.remove(rules.EMPTY_BOARD, 'a', NOW, ['a'], NOW + 10 * MIN)
  expect(ids(rules.compose(ahead, [digest('a', -10, { lastReplyMs: NOW + 10 * MIN }), digest('b', 4)], [], NOW + MIN))).toEqual(['b'])
})

test('under Freeze, Refresh holds a tile that came back after its close, and no place for one still closed', async () => {
  let state = rules.toggleFreeze(rules.EMPTY_BOARD, ['a', 'b'], NOW)
  state = rules.remove(state, 'a', NOW)
  const replied = [digest('a', -1, { lastReplyMs: NOW + MIN }), digest('b', 4)]
  const back = rules.refresh(state, rules.notClosed(state, ['a', 'b'], replied, [], NOW + 2 * MIN), NOW + 2 * MIN)
  expect(back.frozen?.ids).toEqual(['a', 'b'])
  expect(ids(rules.compose(back, replied, [], NOW + 2 * MIN))).toEqual(['a', 'b'])
  const still = [digest('a', 5, { lastReplyMs: NOW - 5 * MIN }), digest('b', 4)]
  expect(rules.refresh(state, rules.notClosed(state, ['a', 'b'], still, [], NOW + MIN), NOW + MIN).frozen?.ids).toEqual(['b'])
})

test('Put back after a close leaves no Tile hidden · Undo behind', async () => {
  const closed = rules.remove(rules.EMPTY_BOARD, 'a', NOW)
  expect(rules.restore(closed, 'a').undo).toBeUndefined()
  // Putting back another item keeps the step.
  expect(rules.restore(closed, 'z').undo?.action).toBe('remove')
})

test('the list of what is off the board puts closed tiles first, the latest closed on top', async () => {
  const ds = [digest('old', 30), digest('c1', 20), digest('c2', 25), digest('p', 1, { isScripted: true })]
  let state = rules.clear(rules.EMPTY_BOARD, ['old'], NOW - 10 * MIN)
  state = rules.remove(state, 'c2', NOW - MIN)
  state = rules.remove(state, 'c1', NOW)
  expect(rules.compose(state, ds, [], NOW).hidden.map(t => t.id)).toEqual(['c1', 'c2', 'p', 'old'])
})

test('Undo of a close takes back only the close', async () => {
  const ds = [digest('a', 5), digest('b', 4), digest('c', 3)]
  let state = rules.togglePin(rules.togglePin(rules.EMPTY_BOARD, 'a'), 'b')
  state = rules.clear(state, ['c'], NOW - MIN)
  state = rules.remove(state, 'a', NOW)
  // After the close: b is unpinned, and c is put back.
  state = rules.togglePin(state, 'b')
  state = rules.restore(state, 'c')
  const undone = rules.undo(state)
  expect(undone.pins).toEqual(['a'])
  expect(undone.added).toEqual(['c'])
  expect(undone.removed).toBeUndefined()
  // b was unpinned after the Clear, so it stays off with what Clear took.
  expect(ids(rules.compose(undone, ds, [], NOW))).toEqual(['a', 'c'])
})

test('a stored undo step that is not whole is dropped, not trusted', async () => {
  expect(rules.asBoard({ pins: [], undo: { action: 'remove', at: NOW } }).undo).toBeUndefined()
  expect(rules.asBoard({ pins: [], undo: { action: 'oops', at: NOW, before: {} } }).undo).toBeUndefined()
  const ok = rules.asBoard({ pins: [], undo: { action: 'remove', at: NOW, before: { pins: 'x' }, ids: ['a', 3] } })
  expect(ok.undo?.before.pins).toEqual([])
  expect(ok.undo?.ids).toEqual(['a'])
  expect(rules.undo(ok).pins).toEqual([])
})

test('closing a pinned tile lets go of its pin, and Undo brings both back', async () => {
  const ds = [digest('a', 5), digest('b', 4)]
  const pinned = rules.togglePin(rules.EMPTY_BOARD, 'a')
  const closed = rules.remove(pinned, 'a', NOW)
  expect(closed.pins).toEqual([])
  expect(ids(rules.compose(closed, ds, [], NOW))).toEqual(['b'])
  const undone = rules.undo(closed)
  expect(undone.pins).toEqual(['a'])
  expect(undone.removed).toBeUndefined()
  expect(ids(rules.compose(undone, ds, [], NOW))).toEqual(['a', 'b'])
})

test('a thread keeps the name it started with; a title that only repeats the reply gives way', async () => {
  const first = digest('w1', 60, { threadKey: 'T', title: 'I will start with the setup check.', titleFrom: 'reply' })
  const last = digest('w2', 1, {
    threadKey: 'T', title: 'I updated the description of pull request 2.', titleFrom: 'reply',
    // A reply-based title is the reply's first line, as the parser cuts it.
    lastReply: 'I updated the description of pull request 2.\n\nI read it back and it matches.',
  })
  const tile = rules.compose(rules.EMPTY_BOARD, [first, last], [], NOW).tiles[0]
  expect(tile?.id).toBe('w2')
  expect(tile?.title).toBe('I will start with the setup check.')
  // A stronger name from any wake wins over a reply's line.
  const named = digest('w3', 30, { threadKey: 'T', title: 'Decoder work', titleFrom: 'ai' })
  expect(rules.compose(rules.EMPTY_BOARD, [first, last, named], [], NOW).tiles[0]?.title).toBe('Decoder work')
  // Alone, the echo gives way to the session's own name, or to Untitled session.
  const alone = { ...last, threadKey: undefined }
  expect(rules.toTile(alone, { ...live('w2', 'idle'), name: 'decoder' }, rules.EMPTY_BOARD, NOW).title).toBe('decoder')
  expect(rules.toTile(alone, undefined, rules.EMPTY_BOARD, NOW).title).toBe('Untitled session')
  // A reply that only starts the same way is not a repeat.
  const near = { ...alone, title: 'Let me check.', lastReply: 'Let me check the logs first.' }
  expect(rules.toTile(near, undefined, rules.EMPTY_BOARD, NOW).title).toBe('Let me check.')
  // A title from a typed prompt is kept even when the reply repeats it.
  const typed = { ...alone, titleFrom: 'prompt' as const }
  expect(rules.toTile(typed, undefined, rules.EMPTY_BOARD, NOW).title).toBe(last.title)
})
