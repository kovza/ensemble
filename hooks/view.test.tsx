import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { Digest } from '../types'

const NOW = Date.now()

function digest(id: string, extra: Partial<Digest> = {}): Digest {
  return {
    id,
    title: `Fix the ${id} flow`,
    titleFrom: 'prompt',
    cwd: '/work/demo-app',
    lastReply: 'Done. The tests pass.',
    lastActivityMs: NOW - 60_000,
    pending: 'none',
    endedWith: 'reply',
    hasBackgroundWork: false,
    isAwaitingPeer: false,
    ...extra,
  }
}

const DIGESTS = [
  digest('login'),
  digest('search', {
    pending: 'question',
    endedWith: 'tool',
    question: {
      question: 'Which index should search use?',
      options: [
        { label: 'Trigram', isRecommended: true },
        { label: 'Full text', isRecommended: false },
      ],
      multiSelect: false,
      isAnswered: false,
      answers: [],
    },
  }),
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

test('the board draws tiles, statuses, options and chips on desktop and terminal', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-1', value: { digests: DIGESTS, live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /2 on your board/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Needs you$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Trigram$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Recommended$/ })).toBeDefined()
    expect(await ui.find({ key: 'refresh' })).toBeDefined()
    expect(await ui.find({ key: 'freeze' })).toBeDefined()
    expect(await ui.find({ key: 'clear' })).toBeDefined()
    await ui.unmount()
  }
})

test('Clear board removes unpinned tiles, and Undo brings them back', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-1', value: { digests: DIGESTS, live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'pin:login' })
  await ui.press({ key: 'clear' })
  expect(await ui.find({ type: 'Text', text: /1 on your board · 1 pinned/ })).toBeDefined()
  await ui.press({ key: 'undo' })
  expect(await ui.find({ type: 'Text', text: /2 on your board · 1 pinned/ })).toBeDefined()
  await ui.unmount()
})

test('Clear board is grayed out when only pinned tiles are left', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-1', value: { digests: [DIGESTS[0]], live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'pin:login' })
  let pressed = true
  await ui.press({ key: 'clear' }).catch(() => { pressed = false })
  expect(pressed).toBe(false)
  await ui.unmount()
})

function seedFeed(on: Parameters<TestBody>[1], digests: Digest[] = DIGESTS) {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-1', value: { digests, live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
}

test('the latest reply sits on its own gray panel; the rest of the tile keeps its fill', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const panels = (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor === '#8080801a')
  expect(panels.length).toBe(2) // one per tile with a reply
  expect((await ui.find({ type: 'Text', text: /^Done\. The tests pass\.$/ }))?.props.color).toBeUndefined()
  await ui.unmount()
})

test('a pinned tile shows a filled orange pin, and no tint on the tile', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const pins = async () => (await ui.findAll({ type: 'Svg' })).filter(b => b.props.alt === 'Pinned').length
  const fills = async () => (await ui.findAll({ type: 'Box' })).map(b => b.props.backgroundColor).filter(Boolean).sort()
  const before = await fills()
  expect(await pins()).toBe(0)
  await ui.press({ key: 'pin:login' })
  expect(await pins()).toBe(1)
  expect(await fills()).toEqual(before)
  await ui.press({ key: 'pin:login' })
  await ui.unmount()
  // The terminal has no fills: the pin glyph turns orange.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await term.press({ key: 'pin:login' })
  expect((await term.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('claude')
  await term.press({ key: 'pin:login' })
  await term.unmount()
})

test('opening a tile shows its conversation beside the board when there is room', async ($, on) => {
  seedFeed(on)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140, placement: 'full' }, surface })
    await ui.press({ key: 'open:login' })
    // The board stays, and the conversation sits beside it with its title and an inert reply bar.
    expect(await ui.find({ type: 'Text', text: /2 on your board/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Reply$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Close$/ })).toBeDefined()
    await ui.press({ key: 'close' })
    expect(await ui.find({ type: 'Text', text: /^Reply$/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('on a narrow pane the conversation takes the place of the board, with a way back', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 70 }, surface: 'desktop' })
  await ui.press({ key: 'open:login' })
  expect(await ui.find({ type: 'Text', text: /on your board/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Coming later/ })).toBeDefined()
  await ui.press({ key: 'close' })
  expect(await ui.find({ type: 'Text', text: /2 on your board/ })).toBeDefined()
  await ui.unmount()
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

test('the band above the prompt counts the board and opens it over the whole window', async ($, on) => {
  seedFeed(on)
  const opened: { id: string; placement?: string; closeOnEscape?: boolean }[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true as const } }
  })
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /2 on your board/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 needs you/ })).toBeDefined()
    await ui.press({ key: 'open-board' })
    await ui.unmount()
  }
  expect(opened.map(o => [o.id, o.placement, o.closeOnEscape])).toEqual([
    ['ensemble', 'full', true],
    ['ensemble', 'full', true],
  ])
})

test('the band gives way to a survey', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /on your board/ })).toBeUndefined()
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

test('the conversation sits beside the board from 110 columns, and in its place below', async ($, on) => {
  seedFeed(on)
  for (const [columns, isBeside] of [[110, true], [109, false]] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'desktop' })
    await ui.press({ key: 'open:login' })
    expect((await ui.find({ type: 'Text', text: /on your board/ })) !== undefined).toBe(isBeside)
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
})

test('the terminal draws no fills', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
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
  expect(await ui.find({ type: 'Text', text: /3 on your board/ })).toBeDefined() // the board still draws
  await ui.unmount()
})
