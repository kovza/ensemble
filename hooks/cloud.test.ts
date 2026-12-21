import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { CLOUD_TOOLS, cloudPassDone, cloudSessionsOf, forgetCloud, payloadOf, readCloud, readCloudConversation, rowsOfEvents, statusOfBucket } from './cloud'
import { parseDigest } from './transcript'

const wrap = (json: unknown) => `<other-session nonce="n" untrusted="true">\nheader text:\n    ${JSON.stringify(json)}\n</other-session nonce="n">More rows exist.`

test('only the two read-only remote tools are ever named', async () => {
  expect([...CLOUD_TOOLS]).toEqual(['mcp__claude-code-remote__list_sessions', 'mcp__claude-code-remote__list_events'])
})

test('the list keeps cloud sessions and skips local (bridge) ones', async () => {
  const payload = payloadOf(wrap({ ccr: { data: [
    { id: 'session_a', title: 'Cloud task', updated_at: '2026-01-01T00:00:00Z', status_bucket: 'SESSION_STATUS_BUCKET_BLOCKED', environment_kind: 'cloud', post_turn_summary: { needs_action: 'Which one?' } },
    { id: 'session_b', title: 'Local task', environment_kind: 'bridge', status_bucket: 'SESSION_STATUS_BUCKET_WORKING' },
    { id: '../bad', title: 'Bad id', environment_kind: 'cloud' },
  ] } }))
  const sessions = cloudSessionsOf(payload)
  expect(sessions.map(s => s.id)).toEqual(['session_a'])
  expect(sessions[0]?.status).toBe('needs-you')
  expect(sessions[0]?.needsAction).toBe('Which one?')
})

test('bucket names map to board statuses', async () => {
  expect(statusOfBucket('SESSION_STATUS_BUCKET_WORKING', '')).toBe('working')
  expect(statusOfBucket('SESSION_STATUS_BUCKET_REVIEW_READY', '')).toBe('done')
  expect(statusOfBucket('SESSION_STATUS_BUCKET_FAILED', '')).toBe('failed')
  expect(statusOfBucket('', 'SESSION_STATUS_RUNNING')).toBe('working')
})

test('events become rows the transcript parser reads', async () => {
  const payload = payloadOf(wrap({ ccr: { data: [
    { created_at: '2026-01-01T00:00:01Z', user: { uuid: 'u1', internal_anthropic_catchall: { message: { role: 'user', content: 'Ship it' } } } },
    { created_at: '2026-01-01T00:00:02Z', assistant: { uuid: 'a1', internal_anthropic_catchall: { message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Shipped.' }] } } } },
  ] } }))
  const d = parseDigest('session_a', rowsOfEvents(payload))
  expect(d.lastReply).toBe('Shipped.')
  expect(d.title).toBe('Ship it')
})

test('text that is not a payload reads as nothing', async () => {
  expect(payloadOf('no json here')).toBe(undefined)
  expect(payloadOf('{"ccr": {broken')).toBe(undefined)
})

type Row = { id: string; title: string; updated_at: string; status_bucket: string; environment_kind: string }

/** A stand-in for the mod's $: only the tool calls and the wait readCloud makes. */
function fakeEngine(rows: () => Row[], asked: { tool: string; session_id?: string }[], failing = new Set<string>(), listAnswer?: () => unknown) {
  const events = wrap({ ccr: { data: [
    { created_at: '2026-01-01T00:00:00Z', assistant: { message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: 'On it.' }] } } },
  ] } })
  return {
    clock: { sleep: () => new Promise<void>(() => undefined) }, // no call is ever late here
    tool: {
      list: async () => CLOUD_TOOLS.map(name => ({ name })),
      call: async (args: { tool: string; session_id?: string }) => {
        asked.push(args)
        if (args.tool === CLOUD_TOOLS[0]) return listAnswer?.() ?? { result: [{ type: 'text', text: wrap({ ccr: { data: rows() } }) }] }
        if (failing.has(args.session_id ?? '')) throw new Error('boom')
        return { result: [{ type: 'text', text: events }] }
      },
    },
  } as unknown as EngineInterface
}

const row = (id: string, at: number, status_bucket = 'working'): Row =>
  ({ id, title: `Task ${id}`, updated_at: new Date(at).toISOString(), status_bucket, environment_kind: 'cloud' })

test('readCloud never waits, lists at most every 15 s, and backs off from a session that fails', async () => {
  const asked: { tool: string; session_id?: string }[] = []
  const fake = fakeEngine(() => [row('session_ok', 1), row('session_bad', 1, 'blocked')], asked, new Set(['session_bad']))
  const eventCalls = () => asked.filter(a => a.tool === CLOUD_TOOLS[1]).length
  forgetCloud()

  // The first call answers at once, before the pass it started has read anything.
  expect(readCloud(fake, 1_000_000)).toEqual([])
  await cloudPassDone()
  // The failed session still shows, from the list alone.
  expect(readCloud(fake, 1_000_001).map(d => [d.id, d.cloudStatus, d.lastReply, d.title])).toEqual([
    ['session_ok', 'working', 'On it.', 'Task session_ok'],
    ['session_bad', 'needs-you', '', 'Task session_bad'],
  ])
  const callsAfterFirst = asked.length

  // Within 15 s nothing is asked again.
  readCloud(fake, 1_005_000)
  await cloudPassDone()
  expect(asked.length).toBe(callsAfterFirst)

  // After 15 s the list is asked again; the failed session waits out its minute, the other is unchanged.
  readCloud(fake, 1_020_000)
  await cloudPassDone()
  expect(asked.filter(a => a.tool === CLOUD_TOOLS[0]).length).toBe(2)
  expect(eventCalls()).toBe(2)
})

test('every cloud session gets its turn, even while others keep changing', async () => {
  const asked: { tool: string; session_id?: string }[] = []
  let at = 1
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(id => `session_${id}`)
  const fake = fakeEngine(() => ids.map(id => row(id, at)), asked)
  forgetCloud()
  for (const now of [9_000_000, 9_020_000]) {
    at += 1000 // every session changed since the last pass
    readCloud(fake, now)
    await cloudPassDone()
  }
  const loaded = readCloud(fake, 9_020_001).filter(d => d.lastReply === 'On it.').map(d => d.id)
  expect(loaded.sort()).toEqual([...ids].sort())
})

test('a remote call that never answers gives up, and the remote is left alone for a while', async () => {
  const waits: number[] = []
  let calls = 0
  const hung = {
    clock: { sleep: async (ms: number) => { waits.push(ms) } }, // the wait ends at once
    tool: {
      list: async () => CLOUD_TOOLS.map(name => ({ name })),
      call: () => { calls++; return new Promise(() => undefined) },
    },
  } as unknown as EngineInterface
  forgetCloud()
  readCloud(hung, 20_000_000)
  await cloudPassDone() // settles: the call gave up
  expect(waits).toContain(20_000)
  expect(readCloud(hung, 20_000_001)).toEqual([])
  const asked = calls
  readCloud(hung, 20_060_000) // a minute on: still paused
  await cloudPassDone()
  expect(calls).toBe(asked)
  // Opening a cloud conversation while paused asks nothing either.
  await readCloudConversation(hung, 'session_x').catch(() => [])
  expect(calls).toBe(asked)
  readCloud(hung, 20_300_001) // five minutes on: asked again
  await cloudPassDone()
  expect(calls).toBeGreaterThan(asked)
})

test('a list answer that is an error keeps the sessions already shown', async () => {
  const asked: { tool: string; session_id?: string }[] = []
  let answer: unknown
  const fake = fakeEngine(() => [row('session_keep', 1)], asked, new Set(), () => answer)
  forgetCloud()
  readCloud(fake, 30_000_000)
  await cloudPassDone()
  // An error answer that still carries a payload-shaped text, here an empty list.
  answer = { isError: true, result: [{ type: 'text', text: wrap({ ccr: { data: [] } }) }] }
  readCloud(fake, 30_020_000)
  await cloudPassDone()
  expect(readCloud(fake, 30_020_001).map(d => [d.id, d.lastReply])).toEqual([['session_keep', 'On it.']])
})

test('a result that carries the payload twice is still read', async () => {
  const asked: { tool: string; session_id?: string }[] = []
  const text = wrap({ ccr: { data: [row('session_twice', 1)] } })
  const fake = fakeEngine(() => [], asked, new Set(), () => ({ result: [{ type: 'text', text }, { type: 'text', text }] }))
  forgetCloud()
  readCloud(fake, 40_000_000)
  await cloudPassDone()
  expect(readCloud(fake, 40_000_001).map(d => d.id)).toEqual(['session_twice'])
})

test('readCloud follows the Refresh speed: a longer wait between lists, or no cloud calls at all', async () => {
  const asked: { tool: string; session_id?: string }[] = []
  const fake = fakeEngine(() => [row('session_ok', 1)], asked)
  const lists = () => asked.filter(a => a.tool === CLOUD_TOOLS[0]).length
  forgetCloud()

  // Relaxed: once a minute.
  readCloud(fake, 50_000_000, 60_000)
  await cloudPassDone()
  expect(lists()).toBe(1)
  readCloud(fake, 50_030_000, 60_000) // 30 s on: not yet
  await cloudPassDone()
  expect(lists()).toBe(1)
  readCloud(fake, 50_060_000, 60_000) // a minute on: asked again
  await cloudPassDone()
  expect(lists()).toBe(2)

  // A wait under 15 s is held to 15 s.
  readCloud(fake, 50_065_000, 1_000)
  await cloudPassDone()
  expect(lists()).toBe(2)

  // Local only: no call, and nothing from earlier passes is shown.
  const before = asked.length
  expect(readCloud(fake, 60_000_000, 0)).toEqual([])
  await cloudPassDone()
  expect(asked.length).toBe(before)
})
