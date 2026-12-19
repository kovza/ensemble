// Ensemble: a live, read-only board of your own Claude Code sessions.
// Wiring only: events, the refresh timer, the band above the prompt, the
// full-window board pane and /ensemble.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { BoardState, ChatMessage, Digest, Filters } from '../types'
import * as rules from './board'
import { readCloudConversation } from './cloud'
import { cleanMessages, readConversation, readFeed } from './sources'
import { drawBand, drawScreen, type BandView, type BoardActions, type Chat } from './view'

type $ = EngineInterface

const BOARD_PANE = 'ensemble'
const EVERY_MS = 3000
/** Redraw at least this often, so "Updated just now" and ages stay true. */
const STALE_MS = 15_000
const STORE_KEY = 'board'

// feed-2: digests carry asksYou and isTrivial; a feed read by an older version is read again.
const feed = atom({ plugin: 'ensemble', key: 'feed' } as const, { digests: [], live: [], readAt: 0 }, { shape: 'feed-2' })
const board = atom({ plugin: 'ensemble', key: 'board' } as const, rules.EMPTY_BOARD, { shape: 'board-1' })
const openId = atom({ plugin: 'ensemble', key: 'openId' } as const, '')
const loaded = atom({ plugin: 'ensemble', key: 'loaded' } as const, 0)
const filters = atom({ plugin: 'ensemble', key: 'filters' } as const, rules.NO_FILTERS, { shape: 'filters-1' })

// Module variables start over on a reload; that is fine for these.
let isReading = false
let lastSig = ''
/** The store's version this session's board last matched. */
let storeVersion = -1
/**
 * The session the board is drawn in: its transcript's name, left off its own board.
 * Asked each time, since /clear starts a new session under the same module.
 */
async function selfOf($: $): Promise<string | undefined> {
  const name = (await $.session.info()).transcriptPath.replace(/\\/g, '/').split('/').pop() ?? ''
  return name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) || undefined : undefined
}

/** Take the board from the store when another session changed it. */
async function syncBoard($: $) {
  const held = await $.store.get(STORE_KEY, { isVersioned: true })
  if (held.version <= storeVersion) return // ours, or older than a write this session just made
  storeVersion = held.version
  await update($, board, () => rules.asBoard(held.value))
}

async function tick($: $) {
  if (isReading) return
  isReading = true
  try {
    await syncBoard($).catch(() => undefined)
    const state = await read($, board)
    // The opened conversation stays in the feed even past the newest sessions.
    const opened = await read($, openId)
    const { digests, live } = await readFeed($, opened ? [...state.pins, opened] : state.pins)
    const now = await $.clock.now()
    const sig = JSON.stringify([digests, live])
    const { readAt } = await read($, feed)
    if (sig !== lastSig || now - readAt >= STALE_MS) {
      lastSig = sig
      await update($, feed, () => ({ digests, live, readAt: now }))
    }
  } catch (error) {
    // The error's name only: a message could carry text from a session.
    $.ui.log(`ensemble: could not read sessions (${error instanceof Error ? error.name : 'error'})`, { to: 'debug' })
  } finally {
    isReading = false
  }
}

/**
 * Change the board's rules state. The store is shared by every open session, so
 * the change applies to what it holds now and lands only if nobody wrote between.
 */
async function change($: $, fn: (s: BoardState, now: number) => BoardState) {
  const now = await $.clock.now()
  for (let tries = 0; tries < 5; tries++) {
    const held = await $.store.get(STORE_KEY, { isVersioned: true })
    const next = fn(rules.asBoard(held.value), now)
    const { isSet, version } = await $.store.set(STORE_KEY, next, { ifVersion: held.version })
    if (isSet) {
      storeVersion = version
      await update($, board, () => next)
      return
    }
  }
  $.ui.log('ensemble: the board changed elsewhere; try again', { to: 'debug' })
}

/**
 * Open the board over the whole window, where the surface can, showing the board
 * itself rather than a conversation left open last time. Only the person's press
 * or command asks.
 */
async function openBoard($: $) {
  await update($, openId, () => '')
  return $.ui.open({ id: BOARD_PANE, title: 'Ensemble', placement: 'full', closeOnEscape: true })
}

/** Run a press's work without waiting; a failure is dropped (the next tick redraws what is true). */
function quietly(work: Promise<unknown>) {
  work.catch(() => undefined)
}

/** The board as the person sees it now, with their filters. */
async function boardNow($: $, withFilters = true): Promise<rules.Board> {
  const [state, f, narrow] = await Promise.all([read($, board), read($, feed), read($, filters)])
  const options = { selfId: await selfOf($), filters: withFilters ? { ...rules.NO_FILTERS, ...narrow } : rules.NO_FILTERS }
  return rules.compose(rules.asBoard(state), f.digests, f.live, await $.clock.now(), options)
}

/**
 * Every item on the board now, whatever the person narrowed it to: Done ones
 * whether or not their lane is open, and short sessions left off by default.
 */
async function shownIds($: $): Promise<string[]> {
  const [state, f] = await Promise.all([read($, board), read($, feed)])
  const options = { selfId: await selfOf($), filters: { ...rules.NO_FILTERS, showTrivial: true } }
  const b = rules.compose(rules.asBoard(state), f.digests, f.live, await $.clock.now(), options)
  return [...b.needYou, ...b.working, ...b.done, ...b.older].map(t => t.id)
}

function actions($: $): BoardActions {
  return {
    open: id => quietly(update($, openId, now => (now === id ? '' : id))),
    close: () => quietly(update($, openId, () => '')),
    pin: id => quietly(change($, s => rules.togglePin(s, id))),
    hide: id =>
      quietly((async () => {
        if ((await read($, openId)) === id) await update($, openId, () => '')
        await change($, (s, now) => rules.hide(s, id, now))
      })()),
    filter: (patch: Partial<Filters>) => quietly(update($, filters, f => ({ ...rules.NO_FILTERS, ...f, ...patch }))),
    refresh: () =>
      quietly((async () => {
        const [f, me] = await Promise.all([read($, feed), selfOf($)])
        const latest = [...f.digests].filter(d => d.id !== me).sort((a, b) => b.lastActivityMs - a.lastActivityMs).map(d => d.id)
        await change($, (s, now) => rules.refresh(s, latest, now))
      })()),
    freeze: () =>
      quietly((async () => {
        const ids = await shownIds($)
        await change($, (s, now) => rules.toggleFreeze(s, ids, now))
      })()),
    // Hide all done: every Done item listed, its lane open or not.
    clear: () =>
      quietly((async () => {
        const b = await boardNow($)
        const ids = [...b.done, ...b.older].map(t => t.id)
        await change($, (s, now) => rules.clear(s, ids, now))
      })()),
    undo: () => quietly(change($, s => rules.undo(s))),
  }
}

/** `work`, or a failure if it takes over a minute: a load never shows "Loading" for good. */
async function withinMinute<T>($: $, work: Promise<T>): Promise<T> {
  const late = Symbol('late')
  const answer = await Promise.race([work, $.clock.sleep(60_000).then(() => late)])
  if (answer === late) throw new Error('ensemble: took too long')
  return answer as T
}

type CloudChat = { id: string; at: number; asked: number; messages?: ChatMessage[]; isDone: boolean }
let cloudOpen: CloudChat | undefined

/**
 * A cloud session's conversation, without waiting on it: the first ask starts
 * the load and answers nothing yet; the board redraws when it lands. Asked for
 * again only when the session changed, one request at a time, and not again
 * within a minute of a failed one.
 */
function cloudConversation($: $, id: string, at: number, now: number): CloudChat {
  const c = cloudOpen
  // One load at a time: a session that changed while its load runs is asked again after.
  if (c && c.id === id && !c.isDone) return c
  const isStale = !c || c.id !== id || c.at !== at
  const isRetry = c && c.isDone && !c.messages && now - c.asked > 60_000
  if (!isStale && !isRetry) return c
  // Set before any await, so two draws close together start one request.
  // A newer load of the same conversation keeps showing what it had until the new one lands.
  const mine: CloudChat = { id, at, asked: now, isDone: false, messages: c?.id === id ? c.messages : undefined }
  cloudOpen = mine
  quietly(
    readCloudConversation($, id)
      .then(m => withinMinute($, cleanMessages($, m)))
      .then(
        m => { mine.messages = m },
        () => undefined,
      )
      .finally(() => {
        mine.isDone = true
        if (cloudOpen === mine) quietly(update($, loaded, n => n + 1))
      }),
  )
  return mine
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await syncBoard($).catch(() => undefined)
    await $.command.register({ name: 'ensemble', description: 'Open the Ensemble board of your sessions' })
    void tick($)
    $.clock.every(EVERY_MS, () => void tick($))
    return next(e)
  })

  on('command.run', { command: 'ensemble' }, async $ => {
    const { isPlaced } = await openBoard($)
    return { text: isPlaced ? 'Ensemble board opened.' : 'The board cannot open here.', isTextDisplayOnly: true as const }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const E = $.ui.resolve(e)
    const f = await read($, feed)
    // The band counts the whole board, whatever the person narrowed it to.
    return drawBand(E, e.surface, bandOf(await boardNow($, false), f.readAt), () => quietly(openBoard($)))
  })

  on('ui.render', { component: 'Pane', requestId: BOARD_PANE }, async ($, e) => {
    const E = $.ui.resolve(e)
    const [f, state, narrow, id] = await Promise.all([read($, feed), read($, board), read($, filters), read($, openId)])
    await read($, loaded) // redraw when a cloud conversation lands
    const now = await $.clock.now()
    const view = {
      board: await boardNow($),
      state: rules.asBoard(state),
      filters: { ...rules.NO_FILTERS, ...narrow },
      names: f.digests.map(d => rules.sourceNameOf(d, f.live.find(l => l.sessionId === d.id))),
      now,
      readAt: f.readAt,
      columns: e.props.bodyColumns ?? e.viewport?.columns ?? 80,
    }
    // Minimized to a small widget on the desktop app: the summary, not the grid.
    if (e.props.placement === 'widget') return drawBand(E, e.surface, bandOf(await boardNow($, false), f.readAt), () => quietly(openBoard($)))
    const digest = id ? f.digests.find(d => d.id === id) : undefined
    return drawScreen(E, e.surface, view, actions($), digest ? await chatOf($, digest, now) : undefined)
  })
}

function bandOf(b: rules.Board, readAt: number): BandView {
  return { needYou: b.counts.needYou, working: b.counts.working, readAt }
}

/** The conversation of the tile the person opened. */
async function chatOf($: $, d: Digest, now: number): Promise<Chat> {
  const title = d.title || 'Conversation'
  if (d.isCloud) {
    const c = cloudConversation($, d.id, d.lastActivityMs, now)
    if (c.messages) return { title, messages: c.messages, isCut: true }
    return { title, messages: [], isCut: false, state: c.isDone ? 'failed' : 'loading' }
  }
  const convo = await readConversation($, d.id).catch(() => undefined)
  return convo ? { title, ...convo } : { title, messages: [], isCut: false, state: 'failed' }
}
