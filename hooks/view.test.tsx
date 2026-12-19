import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { Digest } from '../types'

const NOW = Date.now()

function digest(id: string, extra: Partial<Digest> = {}): Digest {
  return {
    id,
    title: `Fix the ${id} flow`,
    titleFrom: 'prompt',
    cwd: 'demo-app',
    lastReply: 'Done. The tests pass.',
    lastActivityMs: NOW - 60_000,
    pending: 'none',
    endedWith: 'reply',
    hasBackgroundWork: false,
    isAwaitingPeer: false,
    asksYou: false,
    isTrivial: false,
    ...extra,
  }
}

const QUESTION = {
  question: 'Which index should search use?',
  options: [
    { label: 'Trigram', isRecommended: true },
    { label: 'Full text', isRecommended: false },
  ],
  multiSelect: false,
  isAnswered: false,
  answers: [],
}

/** One of each lane: a question waiting, a turn still running, a finished one. */
const DIGESTS = [
  digest('login'),
  digest('search', { pending: 'question', endedWith: 'tool', question: QUESTION }),
  digest('deploy', { endedWith: 'tool', cwd: 'infra', lastReply: 'Running the **migration** now.' }),
]

const PANE = {
  plugin: 'ensemble',
  component: 'Pane',
  requestId: 'ensemble',
  props: {
    title: 'Ensemble',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** The board's own session: its transcript names it, so it is left off. */
const SELF = 'self-session'

function seedFeed(on: Parameters<TestBody>[1], digests: Digest[] = DIGESTS) {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on)
  on('session.info', () => ({ value: { transcriptPath: `/home/demo/.claude/projects/demo-app/${SELF}.jsonl` } }) as never)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-2', value: { digests, live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
}

test('the board draws its lanes: Needs you, Working, and Done folded', async ($, on) => {
  seedFeed(on)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^Ensemble$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Needs you · 1$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Working · 1$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Done · 1$/ })).toBeDefined()
    // The status line counts each lane.
    expect(await ui.find({ type: 'Text', text: /^1 needs you$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^1 working$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^1 done$/ })).toBeDefined()
    // A question reads as its question; markdown is stripped; Done stays folded.
    expect(await ui.find({ type: 'Text', text: /Which index should search use\? · 2 options/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Running the migration now\.$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeUndefined()
    await ui.press({ key: 'lane:done' })
    expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeDefined()
    // The menu holds Pause, Hide all done, Undo and Presentation mode, out of sight until opened.
    expect(await ui.find({ key: 'freeze' })).toBeUndefined()
    await ui.press({ key: 'menu' })
    for (const key of ['freeze', 'clear', 'present']) expect(await ui.find({ key })).toBeDefined()
    // Both are kept for the next surface: fold them back.
    await ui.press({ key: 'menu' })
    await ui.press({ key: 'lane:done' })
    await ui.unmount()
  }
})

test('the board leaves out the session it is drawn in', async ($, on) => {
  seedFeed(on, [...DIGESTS, digest(SELF, { title: 'The session reading the board', pending: 'question', endedWith: 'tool' })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Needs you · 1$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /The session reading the board/ })).toBeUndefined()
  await ui.unmount()
})

test('Hide all done hides the done tiles, and Undo brings them back', async ($, on) => {
  seedFeed(on, [...DIGESTS, digest('notes', { lastActivityMs: NOW - 120_000 })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'lane:done' })
  await ui.press({ key: 'pin:login' })
  await ui.press({ key: 'menu' })
  await ui.press({ key: 'clear' })
  // The pinned one stays; the other goes.
  expect(await ui.find({ type: 'Text', text: /^Done · 1$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Fix the notes flow/ })).toBeUndefined()
  await ui.press({ key: 'undo' })
  expect(await ui.find({ type: 'Text', text: /^Done · 2$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Fix the notes flow/ })).toBeDefined()
  await ui.unmount()
})

test('Hide all done is grayed out when every done tile is pinned', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'lane:done' })
  await ui.press({ key: 'pin:login' })
  await ui.press({ key: 'menu' })
  let pressed = true
  await ui.press({ key: 'clear' }).catch(() => { pressed = false })
  expect(pressed).toBe(false)
  await ui.unmount()
})

test('a tile can be hidden on its own, and Undo brings it back', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'hide:deploy' })
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^0 working$/ })).toBeDefined()
  await ui.press({ key: 'menu' })
  await ui.press({ key: 'undo' })
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeDefined()
  await ui.unmount()
})

test('a count narrows the board to its lane, and lets go when pressed again', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'count:working' })
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Fix the search flow/ })).toBeUndefined()
  await ui.press({ key: 'count:working' })
  expect(await ui.find({ type: 'Text', text: /Fix the search flow/ })).toBeDefined()
  // Done opens its lane when it is the filter.
  await ui.press({ key: 'count:done' })
  expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeDefined()
  await ui.unmount()
})

test('search and the source chips narrow the board', async ($, on) => {
  seedFeed(on, [...DIGESTS, digest('remote', { isCloud: true, cloudStatus: 'working', title: 'Cloud refactor' })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'search', text: 'deploy' })
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Fix the search flow/ })).toBeUndefined()
  await ui.input({ key: 'search', text: 'nothing like this' })
  expect(await ui.find({ type: 'Text', text: /^Nothing matches$/ })).toBeDefined()
  await ui.input({ key: 'search', text: '' })
  await ui.press({ key: 'source:cloud' })
  expect(await ui.find({ type: 'Text', text: /Cloud refactor/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeUndefined()
  await ui.press({ key: 'source:all' })
  expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeDefined()
  await ui.unmount()
})

test('short throwaway sessions hide behind a chip', async ($, on) => {
  seedFeed(on, [...DIGESTS, digest('hello', { title: 'Say hello', isTrivial: true })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'lane:done' })
  expect(await ui.find({ type: 'Text', text: /Say hello/ })).toBeUndefined()
  await ui.press({ key: 'trivial' })
  expect(await ui.find({ type: 'Text', text: /Say hello/ })).toBeDefined()
  await ui.unmount()
})

test('presentation mode swaps folder names for stand-ins', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^infra$/ })).toBeDefined()
  await ui.press({ key: 'menu' })
  await ui.press({ key: 'present' })
  expect(await ui.find({ type: 'Text', text: /^infra$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Project [AB]$/ })).toBeDefined()
  await ui.unmount()
})

test('presenting, links lose their host and a filtered-out folder is still masked', async ($, on) => {
  const pr = ['https:', '', 'github.com', 'someone', 'demo-app', 'pull', '17'].join('/')
  const site = ['https:', '', 'demo-app.example.com', 'docs'].join('/')
  seedFeed(on, [
    ...DIGESTS,
    digest('remote', { isCloud: true, cloudStatus: 'working', title: 'Cloud work', lastReply: `Opened ${pr}. Notes for infra at ${site}` }),
  ])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^demo-app\.example\.com$/ })).toBeDefined()
  await ui.press({ key: 'menu' })
  await ui.press({ key: 'present' })
  await ui.press({ key: 'source:cloud' })
  // The cloud tile's reply names a local folder whose tile the Cloud chip filtered out.
  expect(await ui.find({ type: 'Text', text: /infra/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /example\.com/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^PR #17$/ })).toBeDefined()
  await ui.unmount()
})

test('Pause holds the whole board, not only what a search shows', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'search', text: 'deploy' })
  await ui.press({ key: 'menu' })
  await ui.press({ key: 'freeze' })
  await ui.input({ key: 'search', text: '' })
  expect(await ui.find({ type: 'Text', text: /^Done · 1$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Paused/ })).toBeDefined()
  await ui.unmount()
})

test('opening a tile shows its conversation beside the board when there is room', async ($, on) => {
  seedFeed(on)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140, placement: 'full' }, surface })
    await ui.press({ key: 'open:deploy' })
    // The board stays, and the conversation sits beside it with an inert reply bar.
    expect(await ui.find({ type: 'Text', text: /^Working · 1$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Reply$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Close$/ })).toBeDefined()
    await ui.press({ key: 'close' })
    expect(await ui.find({ type: 'Text', text: /^Reply$/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('the conversation sits beside the board from 110 columns, and in its place below', async ($, on) => {
  seedFeed(on)
  for (const [columns, isBeside] of [[110, true], [109, false]] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'desktop' })
    await ui.press({ key: 'open:deploy' })
    expect((await ui.find({ type: 'Text', text: /^Working · 1$/ })) !== undefined).toBe(isBeside)
    expect(await ui.find({ type: 'Text', text: /Fix the deploy flow/ })).toBeDefined()
    await ui.press({ key: 'close' })
    expect(await ui.find({ type: 'Text', text: /^Working · 1$/ })).toBeDefined()
    await ui.unmount()
  }
})

const BAND = {
  plugin: 'ensemble',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('the band above the prompt counts what needs you and what runs, and opens the board', async ($, on) => {
  seedFeed(on)
  const opened: { id: string; placement?: string; closeOnEscape?: boolean }[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true as const } }
  })
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /1 needs you/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 working/ })).toBeDefined()
    await ui.press({ key: 'open-board' })
    await ui.unmount()
  }
  expect(opened.map(o => [o.id, o.placement, o.closeOnEscape])).toEqual([
    ['ensemble', 'full', true],
    ['ensemble', 'full', true],
  ])
})

test('the band says All quiet when nothing needs you or runs', async ($, on) => {
  seedFeed(on, [digest('login')])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /All quiet/ })).toBeDefined()
  await ui.unmount()
})

test('the band gives way to a survey', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /need/ })).toBeUndefined()
  await ui.unmount()
})

test('nothing opens by itself; /ensemble opens the board over the whole window', async ($, on) => {
  seedFeed(on)
  const opened: { id: string; placement?: string; closeOnEscape?: boolean }[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true as const } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }) as never)
  await $.session.start({ cwd: '/work/demo-app', surface: 'desktop', isInteractive: true } as unknown as Parameters<typeof $.session.start>[0])
  expect(opened).toEqual([])
  const reply = await $.command.run({ command: 'ensemble', args: '' } as Parameters<typeof $.command.run>[0])
  expect(opened.map(o => [o.id, o.placement, o.closeOnEscape])).toEqual([['ensemble', 'full', true]])
  expect((reply as { isTextDisplayOnly?: boolean }).isTextDisplayOnly).toBe(true)
})

test('the terminal draws no fills', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'lane:done' })
  await ui.press({ key: 'menu' })
  const filled = (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor !== undefined)
  expect(filled).toEqual([])
  await ui.unmount()
})

/** Let promises the draw started settle: everything here is answered in memory. */
async function settle() {
  for (let i = 0; i < 20; i++) await null
}

async function waitFor<T>(look: () => Promise<T | undefined>): Promise<T | undefined> {
  for (let i = 0; i < 50; i++) {
    const found = await look()
    if (found !== undefined) return found
    await settle()
  }
  return undefined
}

test('a cloud conversation loads without holding up the board, and says so when it fails', async ($, on) => {
  const cloud = (id: string) => digest(id, { isCloud: true, cloudStatus: 'working' })
  seedFeed(on, [cloud('session_good'), cloud('session_bad'), cloud('session_slow')])
  on('clock.sleep', () => new Promise<never>(() => undefined)) // no remote call is late here
  on('tool.call', (_, e) => {
    if ((e as { session_id?: string }).session_id === 'session_slow') return new Promise<never>(() => undefined)
    if ((e as { session_id?: string }).session_id === 'session_bad') throw new Error('boom')
    const page = { ccr: { data: [
      { created_at: '2026-01-01T00:00:00Z', assistant: { message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: 'Shipped the fix.' }] } } },
    ] } }
    return { result: [{ type: 'text' as const, text: JSON.stringify(page) }] }
  })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140 }, surface: 'desktop' })
  await ui.press({ key: 'open:session_good' })
  expect(await waitFor(() => ui.find({ type: 'Markdown', text: /Shipped the fix/ }))).toBeDefined()
  await ui.press({ key: 'open:session_bad' })
  expect(await waitFor(() => ui.find({ type: 'Text', text: /Couldn't load this conversation/ }))).toBeDefined()
  await ui.press({ key: 'open:session_slow' })
  expect(await ui.find({ type: 'Text', text: /^Loading the conversation$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Working · 3$/ })).toBeDefined() // the board still draws
  await ui.unmount()
})
