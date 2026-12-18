import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import type { Digest } from '../types'
import { cleanDigest, cleanMessages, maskCacheChars, startTail, takeBytes, type Tail } from './sources'

const enc = new TextEncoder()
const row = (n: number, text: string) => JSON.stringify({ n, text }) + '\n'
const texts = (t: Tail) => t.rows.map(r => JSON.parse(r.text).text)

test('a cut inside a multi-byte character keeps byte positions exact', async () => {
  const file = enc.encode(row(1, 'one — dash') + row(2, '二つ目') + row(3, 'three 🙂'))
  const limit = file.length - 5 // starts inside row 1
  let t = startTail(file.length, limit)
  t = takeBytes(t, file.subarray(t.bytes), false, limit)
  expect(t.bytes).toBe(file.length)
  expect(texts(t)).toEqual(['二つ目', 'three 🙂']) // row 1 was cut, so it is left out
  expect(t.isCut).toBe(true)

  // An appended row is read whole, from exactly where the last read ended.
  const more = enc.encode(row(4, 'four ✓'))
  t = takeBytes(t, more, false, limit * 10)
  expect(texts(t).at(-1)).toBe('four ✓')
  expect(t.bytes).toBe(file.length + more.length)
})

test('a row still being written waits; a cut first row is skipped once', async () => {
  const a = enc.encode(row(1, 'alpha') + row(2, 'beta'))
  let t: Tail = { bytes: 3, needsLineStart: true, isCut: true, rows: [], total: 0 }
  t = takeBytes(t, a.subarray(3), false)
  expect(texts(t)).toEqual(['beta'])
  const partial = enc.encode('{"n":3,"te')
  expect(takeBytes(t, partial, false)).toBe(t)
})

test('a row bigger than the window is stepped past, not read forever', async () => {
  const limit = 16
  const big = enc.encode('x'.repeat(16))
  let t = startTail(0, limit)
  t = takeBytes(t, big, true, limit)
  expect(t.bytes).toBe(16)
  expect(t.needsLineStart).toBe(true)
  const rest = enc.encode('yyy\n' + row(2, 'ok'))
  t = takeBytes(t, rest, false, 1000)
  expect(texts(t)).toEqual(['ok'])
})

test('older rows drop off past the limit', async () => {
  const limit = 60
  let t = startTail(0, limit)
  for (let i = 0; i < 5; i++) t = takeBytes(t, enc.encode(row(i, `row ${i}`)), false, limit)
  expect(t.total <= limit).toBe(true)
  expect(t.isCut).toBe(true)
  expect(texts(t).at(-1)).toBe('row 4')
})

test('a cut that lands exactly on a row start keeps that row', async () => {
  const file = enc.encode('aaaa\nbbbb\ncccc\n')
  let t = startTail(file.length, 10)
  t = takeBytes(t, file.subarray(t.bytes), false, 10)
  expect(t.rows.map(r => r.text)).toEqual(['bbbb', 'cccc'])
})

test('only the masked name of a session folder is kept, never its path', async () => {
  // A stand-in for the mod's $: only Claude Code's own masking, here a pass-through.
  const fake = { session: { redact: async (text: string) => text } } as unknown as EngineInterface
  const d: Digest = {
    id: 's1', title: 'T', titleFrom: 'prompt', cwd: '/home/someone/work/demo-app', lastReply: '', lastActivityMs: 0,
    pending: 'none', endedWith: 'reply', hasBackgroundWork: false, isAwaitingPeer: false,
  }
  expect((await cleanDigest(fake, d)).cwd).toBe('demo-app')
  const leaky = { ...d, cwd: '/home/someone/' + 'tok' + 'en=abc123def456ghi' }
  expect((await cleanDigest(fake, leaky)).cwd).not.toContain('abc123def456ghi')
})

test('the same text masked twice at once is counted once in the cache', async () => {
  // Claude Code's masking answers a little later, so both calls miss the cache before either stores.
  const fake = { session: { redact: async (text: string) => { await null; return text } } } as unknown as EngineInterface
  const text = 'a line said twice at once, ' + 'q'.repeat(50)
  const before = maskCacheChars()
  await cleanMessages(fake, [{ role: 'user', text }, { role: 'user', text }])
  expect(maskCacheChars() - before).toBe(2 * text.length) // the original and its masked copy, once
})
