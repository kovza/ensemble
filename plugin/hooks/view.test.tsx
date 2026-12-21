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
  plugin: 'ensemble-board',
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
      ? { value: { value: { shape: 'feed-2', value: { digests: DIGESTS, live: [], readAt: NOW } }, version: 1 } }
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
      ? { value: { value: { shape: 'feed-2', value: { digests: DIGESTS, live: [], readAt: NOW } }, version: 1 } }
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
      ? { value: { value: { shape: 'feed-2', value: { digests: [DIGESTS[0]], live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'pin:login' })
  let pressed = true
  await ui.press({ key: 'clear' }).catch(() => { pressed = false })
  expect(pressed).toBe(false)
  await ui.unmount()
})

function seedFeed(on: Parameters<TestBody>[1], digests: Digest[] = DIGESTS, store: Record<string, unknown> = {}) {
  on('clock.now', () => ({ value: NOW }))
  mock.store(on, store)
  on('state.get', ($, e, next) =>
    e.key === 'feed'
      ? { value: { value: { shape: 'feed-2', value: { digests, live: [], readAt: NOW } }, version: 1 } }
      : next(e),
  )
}

test('the latest reply sits in its own lighter box, up to three lines', async ($, on) => {
  seedFeed(on, [digest('login', { lastReply: 'One.\nTwo.\nThree.\nFour.\nFive.' })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const boxes = (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor === '#ffffff1f')
  expect(boxes.length).toBe(1)
  expect(boxes[0]!.props.borderStyle).toBe('round')
  const reply = await ui.find({ type: 'Text', text: /^One\./ })
  expect(reply?.props.maxLines).toBe(3)
  expect(reply?.props.color).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Show all$/ })).toBeDefined()
  await ui.unmount()
})

test('pins: every tile shows its pin, outline until pinned, then filled and neutral under a Pinned heading', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const pins = async (alt: string) => (await ui.findAll({ type: 'Svg' })).filter(b => b.props.alt === alt).length
  const hiddenBoxes = async () => (await ui.findAll({ type: 'Box' })).filter(b => b.props.display === 'none').length
  // One pin per tile: as many as there are tiles (each drawn on the tile fill).
  const tiles = (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor === '#8a7f7014').length
  expect(tiles).toBeGreaterThan(1)
  expect(await pins('Pin')).toBe(tiles)
  expect(await pins('Pinned')).toBe(0)
  const hidden = await hiddenBoxes()
  expect(await ui.find({ type: 'Text', text: /^Pinned$/ })).toBeUndefined()
  await ui.press({ key: 'pin:login' })
  // Pinning swaps one outline pin for a filled one; no pin is ever drawn hidden.
  expect(await pins('Pin')).toBe(tiles - 1)
  expect(await pins('Pinned')).toBe(1)
  expect(await hiddenBoxes()).toBe(hidden)
  const pinned = (await ui.findAll({ type: 'Svg' })).find(b => b.props.alt === 'Pinned')
  expect(String(pinned?.props.source)).not.toContain('#d97757')
  expect(await ui.find({ type: 'Text', text: /^Pinned$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Everything else$/ })).toBeDefined()
  // No orange tint, no fill change on the tile.
  expect((await ui.findAll({ type: 'Box' })).some(b => String(b.props.backgroundColor).startsWith('#d97757'))).toBe(false)
  await ui.press({ key: 'pin:login' })
  await ui.unmount()
  // The terminal: ○ on every tile, ● when pinned.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /^○$/ })).toBeDefined()
  await term.press({ key: 'pin:login' })
  expect((await term.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('text')
  await term.press({ key: 'pin:login' })
  await term.unmount()
})

test('a long title stays inside its tile, two lines at most, and the pin keeps its place', async ($, on) => {
  seedFeed(on, [digest('long', { title: 'Build the whole board, '.repeat(12) })])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const title = await ui.find({ type: 'Text', text: /^Build the whole board/ })
  expect(title?.props.maxLines).toBe(2)
  // On the desktop app the title sits in a card as wide as the tile's inside, so it wraps there.
  const boxes = await ui.findAll({ type: 'Box' })
  const tile = boxes.find(b => b.props.backgroundColor === '#8a7f7014')
  expect(boxes.some(b => typeof b.props.width === 'number' && b.props.width === (tile?.props.width as number) - 2)).toBe(true)
  // Elsewhere the title Text is drawn in place, two lines at most.
  for (const surface of ['terminal', 'vscode'] as const) {
    const other = await $.ui.mount({ ...PANE, surface })
    expect((await other.find({ type: 'Text', text: /^Build the whole board/ }))?.props.maxLines).toBe(2)
    await other.unmount()
  }
  // The folder name and then the status give way; the pin and the × keep their place on the right.
  expect(boxes.filter(b => b.props.flexShrink === 1 && b.props.minWidth === 0).length).toBe(2)
  expect(boxes.filter(b => b.props.flexShrink === 0).length).toBe(1)
  await ui.unmount()
})

test('a long board shows its newest 16, and Show N more opens the rest', async ($, on) => {
  seedFeed(on, Array.from({ length: 20 }, (_, i) => digest(`s${i}`, { lastActivityMs: NOW - (i + 1) * 60_000 })))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^16 on your board/ })).toBeDefined()
  await ui.press({ key: 'more' })
  expect(await ui.find({ type: 'Text', text: /^20 on your board/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Show fewer$/ })).toBeDefined()
  await ui.press({ key: 'more' })
  expect(await ui.find({ type: 'Text', text: /^16 on your board/ })).toBeDefined()
  await ui.unmount()
})

test('Put back brings back an item Clear took off', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'clear' })
  expect(await ui.find({ type: 'Text', text: /Fix the login flow/ })).toBeUndefined()
  await ui.press({ key: 'hidden' })
  await ui.press({ key: 'add:login' })
  await ui.press({ key: 'hidden' })
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeDefined()
  await ui.unmount()
})

test('a tile\'s × takes just that tile off; Tile hidden · Undo, and Put back, bring it back', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Every tile has its ×, beside its pin.
  expect((await ui.findAll({ type: 'Svg' })).filter(b => b.props.alt === 'Remove from board').length).toBe(2)
  await ui.press({ key: 'remove:login' })
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Fix the search flow$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Tile hidden · Undo/ })).toBeDefined()
  await ui.press({ key: 'undo' })
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeDefined()
  // Refresh does not bring a closed tile back; Put back does.
  await ui.press({ key: 'remove:login' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeUndefined()
  await ui.press({ key: 'hidden' })
  expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Put back/ })).toBeDefined()
  await ui.press({ key: 'add:login' })
  // Nothing is left off the board, so the list and its button go.
  expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeDefined()
  await ui.unmount()
  // The terminal draws a × glyph in the same quiet gray as the pin.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await term.find({ type: 'Text', text: /^×$/ }))?.props.color).toBe('inactive')
  await term.unmount()
})

test('a tile changed since the board was last opened carries a dot', async ($, on) => {
  // The board was last opened ten minutes ago.
  seedFeed(on, [digest('old', { lastActivityMs: NOW - 3_600_000 }), digest('fresh', { lastActivityMs: NOW - 60_000 })], { seen: { at: NOW - 600_000 } })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  await $.command.run({ command: 'ensemble', args: '' } as Parameters<typeof $.command.run>[0])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text', text: /^●$/ })).length).toBe(1)
  await ui.unmount()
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
  plugin: 'ensemble-board',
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

test('in the editor panel the pin and × are glyphs, and the title is plain text with a › that opens it', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const labels = async () => (await ui.findAll({ type: 'Button' })).map(b => b.props.label)
  expect((await labels()).filter(l => l === '○').length).toBe(2)
  expect((await labels()).filter(l => l === '×').length).toBe(2)
  expect(await labels()).not.toContain('Pin')
  expect(await labels()).not.toContain('Remove from board')
  // The title is not a button there: no Button carries it as its label.
  expect(await labels()).not.toContain('Fix the login flow')
  expect(await ui.find({ type: 'Text', text: /^Fix the login flow$/ })).toBeDefined()
  await ui.press({ key: 'pin:login' })
  expect(await labels()).toContain('●')
  await ui.press({ key: 'pin:login' })
  // Its › opens the conversation.
  await ui.press({ key: 'open:login' })
  expect(await ui.find({ type: 'Text', text: /^Board$/ })).toBeDefined()
  await ui.unmount()
})

test('Hidden (N) sits with the board buttons on every surface and opens the list of what is off the board', async ($, on) => {
  const many = Array.from({ length: 23 }, (_, i) => digest(`s${i}`, { lastActivityMs: NOW - (i + 1) * 60_000 }))
  seedFeed(on, many)
  for (const surface of ['terminal', 'vscode', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^Hidden/ })).toBeUndefined()
    await ui.press({ key: 'remove:s0' })
    await ui.press({ key: 'remove:s1' })
    expect(await ui.find({ type: 'Text', text: /^Hidden \(2\)$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeUndefined()
    await ui.press({ key: 'hidden' })
    expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /^Put back$/ })).length).toBe(2)
    // Pressed again, the list folds away.
    await ui.press({ key: 'hidden' })
    expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeUndefined()
    await ui.press({ key: 'hidden' })
    await ui.press({ key: 'add:s0' })
    await ui.press({ key: 'add:s1' })
    expect(await ui.find({ type: 'Text', text: /^Hidden/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('a long list of what is off the board shows its first 20 and counts the rest', async ($, on) => {
  const many = Array.from({ length: 30 }, (_, i) => digest(`s${i}`, { lastActivityMs: NOW - (i + 1) * 60_000 }))
  seedFeed(on, many)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'clear' })
  await ui.press({ key: 'hidden' })
  expect((await ui.findAll({ type: 'Text', text: /^Put back$/ })).length).toBe(20)
  expect(await ui.find({ type: 'Text', text: /^10 more$/ })).toBeDefined()
  await ui.unmount()
})

test('Clear board leaves the list of what is off the board folded', async ($, on) => {
  seedFeed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'remove:login' })
  await ui.press({ key: 'hidden' })
  await ui.press({ key: 'add:login' })
  await ui.press({ key: 'clear' })
  expect(await ui.find({ type: 'Text', text: /^Hidden \(\d+\)$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Removed from your board$/ })).toBeUndefined()
  await ui.unmount()
})

test('the footer names the repo on every surface', async ($, on) => {
  seedFeed(on)
  for (const surface of ['terminal', 'vscode', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^Ensemble · github\.com\/kovza\/ensemble$/ })).toBeDefined()
    await ui.unmount()
  }
})

test('on the editor panel the tiles grow to fill each row; elsewhere they keep their worked-out width', async ($, on) => {
  seedFeed(on)
  const props = { ...PANE.props, bodyColumns: 140, placement: 'full' } as const
  const isTile = (b: { props: Record<string, unknown> }) => b.props.padding === 1 && b.props.gap === 1 && b.props.flexDirection === 'column' && b.props.width !== undefined
  const ui = await $.ui.mount({ ...PANE, props, surface: 'vscode' })
  const tiles = (await ui.findAll({ type: 'Box' })).filter(isTile)
  expect(tiles.length).toBe(2)
  for (const t of tiles) {
    expect(t.props.width).toBe(34)
    expect(t.props.flexGrow).toBe(1)
    expect(t.props.minWidth).toBe(0)
  }
  // Empty slots after the last tile keep a short last row as wide as the others.
  expect((await ui.findAll({ type: 'Box' })).filter(b => b.props.height === 0 && b.props.flexGrow === 1).length).toBe(16)
  // Each tile keeps its own row below it, so the grid sets no rowGap (the slots that wrap take no room).
  const grids = (await ui.findAll({ type: 'Box' })).filter(b => b.props.flexWrap === 'wrap' && b.props.columnGap === 2)
  expect(grids.length).toBe(1)
  expect(grids[0]?.props.rowGap).toBeUndefined()
  // With a conversation open, the board takes what the conversation leaves.
  await ui.press({ key: 'open:login' })
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.width === 0 && b.props.flexGrow === 1)).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^Reply$/ })).toBeDefined()
  await ui.press({ key: 'close' })
  await ui.unmount()
  // On a narrow panel the conversation takes the board's place at the panel's own width.
  const narrow = await $.ui.mount({ ...PANE, props: { ...props, bodyColumns: 90 }, surface: 'vscode' })
  await narrow.press({ key: 'open:login' })
  expect(await narrow.find({ type: 'Text', text: /on your board/ })).toBeUndefined()
  const column = (await narrow.findAll({ type: 'Box' })).find(b => b.props.flexDirection === 'column' && b.props.gap === 1)
  expect(column?.props.width).toBeUndefined()
  await narrow.press({ key: 'close' })
  await narrow.unmount()

  for (const surface of ['terminal', 'desktop'] as const) {
    const other = await $.ui.mount({ ...PANE, props, surface })
    const boxes = await other.findAll({ type: 'Box' })
    const fixed = boxes.filter(isTile)
    expect(fixed.length).toBe(2)
    // 140 columns: three tiles of 45 with two gaps of 2 between them.
    for (const t of fixed) {
      expect(t.props.width).toBe(45)
      expect(t.props.flexGrow).toBeUndefined()
    }
    expect(boxes.some(b => b.props.height === 0)).toBe(false)
    await other.unmount()
  }
})
