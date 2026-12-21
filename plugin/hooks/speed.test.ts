import { expect, mock, test, type TestBody } from 'claude-code/testing'
import { speedOf, SPEEDS } from './speed'

test('each Refresh speed checks this computer and the cloud as often as it says', async () => {
  expect(speedOf({ refreshSpeed: 'Normal' })).toEqual({ localMs: 3_000, cloudMs: 15_000 })
  expect(speedOf({ refreshSpeed: 'Fast' })).toEqual({ localMs: 2_000, cloudMs: 15_000 })
  expect(speedOf({ refreshSpeed: 'Relaxed' })).toEqual({ localMs: 10_000, cloudMs: 60_000 })
  expect(speedOf({ refreshSpeed: 'Local only' })).toEqual({ localMs: 3_000, cloudMs: 0 })
})

test('an unset, unknown or odd Refresh speed is Normal', async () => {
  for (const options of [undefined, {}, { refreshSpeed: 'Turbo' }, { refreshSpeed: 2 }, { refreshSpeed: 'toString' }, { refreshSpeed: '__proto__' }]) {
    expect(speedOf(options)).toEqual(SPEEDS.Normal)
  }
})

test('no choice checks this computer more often than every 2 s, or the cloud more often than every 15 s', async () => {
  for (const name of Object.keys(SPEEDS)) {
    const s = speedOf({ refreshSpeed: name })
    expect(s.localMs).toBeGreaterThanOrEqual(2_000)
    expect(s.cloudMs === 0 || s.cloudMs >= 15_000).toBe(true)
  }
})

/** Start a session with the given setting; report the timer it set and how often it asked for the cloud. */
async function started($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) {
  const timers: number[] = []
  let cloudAsks = 0
  let listed = 0
  mock.store(on)
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', (_, e) => {
    timers.push(e.ms)
    return { value: undefined } as never
  })
  // Enough for the first check to reach the cloud part: a transcript path to find the config folder, empty folders.
  on('session.info', () => ({ value: { transcriptPath: '/home/someone/.claude/projects/-work-demo/me.jsonl' } }) as never)
  on('fs.list', () => {
    listed++
    return { value: [] } as never
  })
  on('tool.list', () => {
    cloudAsks++
    return { value: [] } as never
  })
  on('tool.call', () => {
    cloudAsks++
    return { result: [] } as never
  })
  await $.session.start({ cwd: '/work/demo-app', surface: 'desktop', isInteractive: true } as unknown as Parameters<typeof $.session.start>[0])
  // The first check runs at once, unawaited: wait until it has listed the folders.
  const later = (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout
  for (let i = 0; i < 400 && listed === 0; i++) await new Promise<void>(r => later(r, 5))
  // The cloud part starts beside that listing: give it up to a second to ask (a choice that never asks waits it out).
  for (let i = 0; i < 200 && cloudAsks === 0; i++) await new Promise<void>(r => later(r, 5))
  return { timers, cloudAsks, listed }
}

for (const [name, localMs, asksCloud] of [['Normal', 3_000, true], ['Fast', 2_000, true], ['Relaxed', 10_000, true], ['Local only', 3_000, false]] as const) {
  test(`with Refresh speed ${name}, the board checks every ${localMs / 1000} s${asksCloud ? '' : ' and never asks for the cloud'}`, { options: { refreshSpeed: name } }, async ($, on) => {
    const { timers, cloudAsks, listed } = await started($, on)
    expect(timers).toContain(localMs)
    expect(listed).toBeGreaterThan(0) // the check ran
    expect(cloudAsks > 0).toBe(asksCloud)
  })
}

test('with Refresh speed Local only, opening a cloud tile left from before makes no cloud call', { options: { refreshSpeed: 'Local only' } }, async ($, on) => {
  let cloudCalls = 0
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  mock.store(on)
  const cloud = {
    id: 'session_demo', title: 'A cloud task', titleFrom: 'custom', lastReply: 'On it.', lastActivityMs: 1_699_999_990_000,
    pending: 'none', endedWith: 'reply', hasBackgroundWork: false, isAwaitingPeer: false, isCloud: true, cloudStatus: 'working',
  }
  on('state.get', ($, e, next) =>
    e.key === 'feed' ? { value: { value: { shape: 'feed-1', value: { digests: [cloud], live: [], readAt: 1_700_000_000_000 } }, version: 1 } }
    : e.key === 'openId' ? { value: { value: 'session_demo', version: 1 } }
    : next(e),
  )
  on('tool.call', () => {
    cloudCalls++
    return { result: [] } as never
  })
  on('tool.list', () => {
    cloudCalls++
    return { value: [] } as never
  })
  const ui = await $.ui.mount({ plugin: 'ensemble-board', component: 'Pane', requestId: 'ensemble', props: { title: 'Ensemble', isFocused: false, bodyColumns: 140, placement: 'full', scroll: { offset: 0, bodyRows: 40 }, view: {} }, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Couldn't load this conversation/ })).toBeDefined()
  expect(cloudCalls).toBe(0)
  await ui.unmount()
})
