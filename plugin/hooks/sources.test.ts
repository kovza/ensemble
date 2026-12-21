import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import type { Digest } from '../types'
import { cleanDigest, cleanMessages, maskCacheChars, readFeed, rootOf, startTail, takeBytes, type Tail } from './sources'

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

test('a thread id the masker would change is dropped, an ordinary one kept', async () => {
  const fake = { session: { redact: async (text: string) => text } } as unknown as EngineInterface
  const d: Digest = {
    id: 's1', title: 'T', titleFrom: 'prompt', lastReply: '', lastActivityMs: 0,
    pending: 'none', endedWith: 'reply', hasBackgroundWork: false, isAwaitingPeer: false,
  }
  expect((await cleanDigest(fake, { ...d, threadKey: 'cmsg_01Thread9' })).threadKey).toBe('cmsg_01Thread9')
  expect((await cleanDigest(fake, { ...d, threadKey: '1700000000.000200' })).threadKey).toBe('1700000000.000200')
  const tokenShaped = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5)
  expect('threadKey' in (await cleanDigest(fake, { ...d, threadKey: tokenShaped }))).toBe(false)
})

test('the same text masked twice at once is counted once in the cache', async () => {
  // Claude Code's masking answers a little later, so both calls miss the cache before either stores.
  const fake = { session: { redact: async (text: string) => { await null; return text } } } as unknown as EngineInterface
  const text = 'a line said twice at once, ' + 'q'.repeat(50)
  const before = maskCacheChars()
  await cleanMessages(fake, [{ role: 'user', text }, { role: 'user', text }])
  expect(maskCacheChars() - before).toBe(2 * text.length) // the original and its masked copy, once
})

test('the configuration folder is the one holding this session\'s own transcript', async () => {
  expect(rootOf('/home/someone/.claude/projects/-home-someone-app/abc.jsonl')).toBe('/home/someone/.claude')
  // A session started with no folder still keeps its transcript under projects/.
  expect(rootOf('/home/someone/.claude/projects/-home-someone-scratch-1/abc.jsonl')).toBe('/home/someone/.claude')
  expect(rootOf('/data/cfg/projects/projects/abc.jsonl')).toBe('/data/cfg')
  expect(rootOf('C:\\Users\\someone\\.claude\\projects\\-app\\abc.jsonl')).toBe('C:/Users/someone/.claude')
  for (const odd of ['', 'abc.jsonl', '/home/someone/.claude/projects/abc.jsonl', '/x/projects/p/sub/abc.jsonl', '/x/projects/p/abc.json']) {
    expect(rootOf(odd)).toBe(undefined)
  }
})

test('sessions load with no configRoot, as in a desktop session with no folder', async () => {
  const root = '/home/someone/.claude'
  const rows = [
    { type: 'user', cwd: '/home/someone/work/demo', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'Fix the build' } },
    { type: 'assistant', cwd: '/home/someone/work/demo', timestamp: '2026-01-01T00:00:01Z', uuid: 'u1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'The build is fixed.' }] } },
  ]
  const files: Record<string, string> = {
    [`${root}/projects/-home-someone-work-demo/s1.jsonl`]: rows.map(r => JSON.stringify(r)).join('\n') + '\n',
  }
  const dirs: Record<string, { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number }[]> = {
    [`${root}/sessions`]: [],
    [`${root}/projects`]: [{ name: '-home-someone-work-demo', kind: 'dir', size: 0, mtimeMs: 1 }],
    [`${root}/projects/-home-someone-work-demo`]: [{ name: 's1.jsonl', kind: 'file', size: files[`${root}/projects/-home-someone-work-demo/s1.jsonl`]!.length, mtimeMs: 2 }],
  }
  const touched: string[] = []
  // A stand-in for the mod's $: what one pass reads. session.info has no configRoot, as on the desktop app.
  const fake = {
    session: {
      info: async () => ({ transcriptPath: `${root}/projects/-home-someone-scratch-1/me.jsonl`, isVerified: false }),
      redact: async (text: string) => text,
    },
    clock: { now: async () => 1_000, sleep: () => new Promise<void>(() => undefined) },
    tool: { list: async () => [] },
    fs: {
      list: async (dir: string) => { touched.push(dir); return dirs[dir] ?? [] },
      read: async (path: string, o?: { offset?: number; length?: number }) => {
        touched.push(path)
        const text = files[path] ?? ''
        const at = o?.offset ?? 0
        return text.slice(at, o?.length === undefined ? undefined : at + o.length)
      },
    },
  } as unknown as EngineInterface
  const { digests } = await readFeed(fake, [])
  expect(digests.map(d => d.id)).toEqual(['s1'])
  expect(digests[0]?.lastReply).toBe('The build is fixed.')
  expect(touched.every(p => p.startsWith(`${root}/sessions`) || p.startsWith(`${root}/projects`))).toBe(true)
})

test('a long woken session takes its thread from its first wake when the end names none', async () => {
  const root = '/home/someone/.claude'
  const dir = `${root}/projects/-home-someone-work-demo`
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const wake = { type: 'user', cwd: '/home/someone/work/demo', timestamp: at(0), message: { role: 'user', content: '<wake reason="mention">\n<thread ts="thread-1">\nnote\n</thread>\n</wake>' } }
  const filler = Array.from({ length: 500 }, (_, i) => ({
    type: 'assistant', cwd: '/home/someone/work/demo', timestamp: at(i + 1), uuid: `u${i}`,
    message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text: 'Working through the list. '.repeat(40) }] },
  }))
  // A set title near the end: before, the start was then never read.
  const end = [{ type: 'ai-title', aiTitle: 'Thread work' }, { ...filler[0]!, uuid: 'last', message: { id: 'mz', role: 'assistant', content: [{ type: 'text', text: 'All done.' }] } }]
  const text = [wake, ...filler, ...end].map(r => JSON.stringify(r)).join('\n') + '\n'
  expect(text.length > 384 * 1024).toBe(true) // longer than the first read of its end
  const fake = {
    session: { info: async () => ({ transcriptPath: `${root}/projects/-home-someone-scratch-2/me.jsonl`, isVerified: false }), redact: async (t: string) => t },
    clock: { now: async () => 1_000, sleep: () => new Promise<void>(() => undefined) },
    tool: { list: async () => [] },
    fs: {
      list: async (d: string) =>
        d === `${root}/projects` ? [{ name: '-home-someone-work-demo', kind: 'dir', size: 0, mtimeMs: 1 }]
          : d === dir ? [{ name: 'w1.jsonl', kind: 'file', size: text.length, mtimeMs: 2 }] : [],
      read: async (_p: string, o?: { offset?: number; length?: number }) => {
        const from = o?.offset ?? 0
        return text.slice(from, o?.length === undefined ? undefined : from + o.length)
      },
    },
  } as unknown as EngineInterface
  const { digests } = await readFeed(fake, [])
  expect(digests[0]?.title).toBe('Thread work')
  expect(digests[0]?.threadKey).toBe('thread-1')
})

test('a long run is a program\'s only when its very first prompt was: the start is read to tell', async () => {
  const root = '/home/someone/.claude'
  const dir = `${root}/projects/-home-someone-work-demo`
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const program = { entrypoint: 'sdk-cli', turnOrigin: 'sdk', promptSource: 'sdk' }
  const prompt = (extra: object, s: number) => ({ type: 'user', cwd: '/home/someone/work/demo', timestamp: at(s), message: { role: 'user', content: 'Go on' }, ...extra })
  const filler = Array.from({ length: 500 }, (_, i) => ({
    type: 'assistant', cwd: '/home/someone/work/demo', timestamp: at(i + 2), uuid: `u${i}`,
    message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text: 'Working through the list. '.repeat(40) }] },
  }))
  const end = [prompt(program, 900), { ...filler[0]!, uuid: 'last', timestamp: at(901), message: { id: 'mz', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } }]
  // Each case its own file: the start of a file is kept once read.
  const feedOf = async (name: string, first: object) => {
    const text = [prompt(first, 1), ...filler, ...end].map(r => JSON.stringify(r)).join('\n') + '\n'
    expect(text.length > 384 * 1024).toBe(true)
    const fake = {
      session: { info: async () => ({ transcriptPath: `${root}/projects/-home-someone-scratch-3/me.jsonl`, isVerified: false }), redact: async (t: string) => t },
      clock: { now: async () => 1_000, sleep: () => new Promise<void>(() => undefined) },
      tool: { list: async () => [] },
      fs: {
        list: async (d: string) =>
          d === `${root}/projects` ? [{ name: '-home-someone-work-demo', kind: 'dir', size: 0, mtimeMs: 1 }]
            : d === dir ? [{ name: `${name}.jsonl`, kind: 'file', size: text.length, mtimeMs: 2 }] : [],
        read: async (_p: string, o?: { offset?: number; length?: number }) => {
          const from = o?.offset ?? 0
          return text.slice(from, o?.length === undefined ? undefined : from + o.length)
        },
      },
    } as unknown as EngineInterface
    return (await readFeed(fake, [])).digests[0]
  }
  // Its end alone looks like a program's; a person started it, so it stays.
  expect((await feedOf('r1', { origin: { kind: 'human' }, turnOrigin: 'human' }))?.isScripted).toBeUndefined()
  expect((await feedOf('r2', program))?.isScripted).toBe(true)
})

test('the first session of a thread, spawned and named only by a later wake deep inside, joins its thread', async () => {
  const root = '/home/someone/.claude'
  const dir = `${root}/projects/-home-someone-work-demo`
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const row = (content: string, i: number) => ({ type: 'user', cwd: '/home/someone/work/demo', timestamp: at(i), message: { role: 'user', content } })
  const say = (text: string, i: number) => ({
    type: 'assistant', cwd: '/home/someone/work/demo', timestamp: at(i), uuid: `u${i}`,
    message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text }] },
  })
  const filler = (from: number, n: number) => Array.from({ length: n }, (_, i) => say('Working through the list. '.repeat(40), from + i))
  const rows = [
    row('<relay from="coordinator" reason="spawn">\n<note>Build it.</note>\n</relay>', 0),
    ...filler(1, 100),
    row('<wake reason="mention">\n<thread ts="thread-1">\n</thread>\n</wake>', 400),
    ...filler(401, 450),
    say('All done.', 900),
  ]
  const text = rows.map(r => JSON.stringify(r)).join('\n') + '\n'
  const wakeAt = text.indexOf('thread-1')
  expect(wakeAt > 64 * 1024 && wakeAt < text.length - 384 * 1024).toBe(true) // neither in the start nor the end read
  let reads = 0
  const fake = {
    session: { info: async () => ({ transcriptPath: `${root}/projects/-home-someone-scratch-3/me.jsonl`, isVerified: false }), redact: async (t: string) => t },
    clock: { now: async () => 1_000, sleep: () => new Promise<void>(() => undefined) },
    tool: { list: async () => [] },
    fs: {
      list: async (d: string) =>
        d === `${root}/projects` ? [{ name: '-home-someone-work-demo', kind: 'dir', size: 0, mtimeMs: 1 }]
          : d === dir ? [{ name: 'first.jsonl', kind: 'file', size: text.length, mtimeMs: 2 }] : [],
      read: async (_p: string, o?: { offset?: number; length?: number }) => {
        reads++
        const from = o?.offset ?? 0
        return text.slice(from, o?.length === undefined ? undefined : from + o.length)
      },
    },
  } as unknown as EngineInterface
  const { digests } = await readFeed(fake, [])
  expect(digests[0]?.threadKey).toBe('thread-1')
  expect(reads).toBeLessThan(6)
})

test('at most four spawned sessions are searched a pass; the next pass finds the rest', async () => {
  const root = '/home/someone/.claude'
  const dir = `${root}/projects/-home-someone-work-many`
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const row = (content: string, i: number) => ({ type: 'user', cwd: '/home/someone/work/many', timestamp: at(i), message: { role: 'user', content } })
  const say = (text: string, i: number) => ({
    type: 'assistant', cwd: '/home/someone/work/many', timestamp: at(i), uuid: `u${i}`,
    message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text }] },
  })
  const filler = (from: number, n: number) => Array.from({ length: n }, (_, i) => say('Working through the list. '.repeat(40), from + i))
  const text = [
    row('<relay from="coordinator" reason="spawn">\n<note>Build it.</note>\n</relay>', 0),
    ...filler(1, 100),
    row('<wake reason="mention">\n<thread ts="thread-many">\n</thread>\n</wake>', 400),
    ...filler(401, 450),
    say('All done.', 900),
  ].map(r => JSON.stringify(r)).join('\n') + '\n'
  const names = ['d1', 'd2', 'd3', 'd4', 'd5'].map(n => `deferred-${n}.jsonl`)
  const fake = {
    session: { info: async () => ({ transcriptPath: `${root}/projects/-home-someone-scratch-4/me.jsonl`, isVerified: false }), redact: async (t: string) => t },
    clock: { now: async () => 1_000, sleep: () => new Promise<void>(() => undefined) },
    tool: { list: async () => [] },
    fs: {
      list: async (d: string) =>
        d === `${root}/projects` ? [{ name: '-home-someone-work-many', kind: 'dir', size: 0, mtimeMs: 1 }]
          : d === dir ? names.map(name => ({ name, kind: 'file', size: text.length, mtimeMs: 2 })) : [],
      read: async (_p: string, o?: { offset?: number; length?: number }) => {
        const from = o?.offset ?? 0
        return text.slice(from, o?.length === undefined ? undefined : from + o.length)
      },
    },
  } as unknown as EngineInterface
  const first = await readFeed(fake, [])
  expect(first.digests.filter(d => d.threadKey === 'thread-many').length).toBe(4)
  const second = await readFeed(fake, [])
  expect(second.digests.filter(d => d.threadKey === 'thread-many').length).toBe(5)
})
