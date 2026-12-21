// Ensemble: a live, read-only board of your own Claude Code sessions.
// Wiring only: events, the refresh timer, the band above the prompt, the
// full-window board pane and /ensemble.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, FsReadOptions, Register } from 'claude-code'
import type { BoardState, ChatMessage, Digest } from '../types'
import type { Engine } from './engine'
import * as rules from './board'
import { CLOUD_TOOLS, readCloudConversation } from './cloud'
import { cleanMessages, readConversation, readFeed } from './sources'
import { speedOf, SPEEDS, type Speed } from './speed'
import { drawBand, drawScreen, type BandView, type BoardActions, type Chat } from './view'

const BOARD_PANE = 'ensemble'
/** How often sessions are checked: the Refresh speed setting, read when the module loads (a change reloads it). */
let speed: Speed = SPEEDS.Normal
/** Redraw at least this often, so "Updated just now" and ages stay true. */
const STALE_MS = 15_000
const BOARD_ENTRY = 'board'
/** When the person last opened the board: a time, nothing else. */
const SEEN_ENTRY = 'seen'

const feed = atom({ plugin: 'ensemble-board', key: 'feed' } as const, { digests: [], live: [], readAt: 0 }, { shape: 'feed-2' }) // feed-2: a digest's isFromProgram (was isScripted)
const board = atom({ plugin: 'ensemble-board', key: 'board' } as const, rules.EMPTY_BOARD, { shape: 'board-1' })
const openId = atom({ plugin: 'ensemble-board', key: 'openId' } as const, '')
const expanded = atom({ plugin: 'ensemble-board', key: 'expanded' } as const, [] as string[])
const loaded = atom({ plugin: 'ensemble-board', key: 'loaded' } as const, 0)
const view = atom({ plugin: 'ensemble-board', key: 'view' } as const, { showAll: false, showHidden: false }, { shape: 'view-1' })
const seenAt = atom({ plugin: 'ensemble-board', key: 'seenAt' } as const, 0)

// Module variables start over on a reload; that is fine for these.
let isReading = false
let lastSig = ''
/** The store's version this session's board last matched. */
let storeVersion = -1

/**
 * Every call the reading files (sources.ts, cloud.ts) make to Claude Code, made
 * here and handed to them: listing and reading files (each path checked by
 * `readable()` first), masking text, the clock, and the cloud tools, which this
 * lets through only for the two read-only ones in CLOUD_TOOLS.
 */
export function engineOf($: EngineInterface): Engine {
  return {
    fs: {
      list: (...args) => $.fs.list(...args),
      // Both forms of the file read: text, or a window of it (`as: 'bytes'` included).
      readFile: ((path: string, options?: FsReadOptions) =>
        options
          ? $.fs.read(path, options)
          : $.fs.read(path)) as Engine['fs']['readFile'],
      stat: (...args) => $.fs.stat(...args),
    },
    session: {
      info: (...args) => $.session.info(...args),
      redact: (...args) => $.session.redact(...args),
    },
    clock: {
      now: (...args) => $.clock.now(...args),
      sleep: (...args) => $.clock.sleep(...args),
    },
    tool: {
      list: (...args) => $.tool.list(...args),
      call: ((input: Parameters<EngineInterface['tool']['call']>[0]) => {
        if (!(CLOUD_TOOLS as readonly string[]).includes(input.tool)) return Promise.reject(new Error('ensemble: not a read-only cloud tool'))
        return $.tool.call(input)
      }) as Engine['tool']['call'],
    },
  }
}

/** Take the board from the store when another session changed it. */
async function syncBoard($: EngineInterface) {
  const held = await $.store.get(BOARD_ENTRY, { isVersioned: true })
  if (held.version <= storeVersion) return // ours, or older than a write this session just made
  storeVersion = held.version
  await update($, board, () => rules.asBoard(held.value))
}

async function tick($: EngineInterface) {
  if (isReading) return
  isReading = true
  try {
    await syncBoard($).catch(() => undefined)
    const state = await read($, board)
    // The opened conversation stays in the feed even past the newest sessions.
    const opened = await read($, openId)
    const { digests, live } = await readFeed(engineOf($), opened ? [...state.pins, opened] : state.pins, speed.cloudMs)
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
async function change($: EngineInterface, fn: (s: BoardState, now: number) => BoardState) {
  const now = await $.clock.now()
  for (let tries = 0; tries < 5; tries++) {
    const held = await $.store.get(BOARD_ENTRY, { isVersioned: true })
    const next = fn(rules.asBoard(held.value), now)
    const { isSet, version } = await $.store.set(BOARD_ENTRY, next, { ifVersion: held.version })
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
async function openBoard($: EngineInterface) {
  await update($, openId, () => '')
  // What changed since the last time the board was opened gets a dot.
  const [held, now] = await Promise.all([$.store.get(SEEN_ENTRY).catch(() => undefined), $.clock.now()])
  const before = typeof (held as { at?: unknown } | undefined)?.at === 'number' ? (held as { at: number }).at : 0
  await Promise.all([update($, seenAt, () => before), $.store.set(SEEN_ENTRY, { at: now }).catch(() => undefined)])
  return $.ui.open({ id: BOARD_PANE, title: 'Ensemble', placement: 'full', closeOnEscape: true })
}

/** Run a press's work without waiting; a failure is dropped (the next tick redraws what is true). */
function quietly(work: Promise<unknown>) {
  work.catch(() => undefined)
}

async function shownIds($: EngineInterface): Promise<string[]> {
  const [state, f] = await Promise.all([read($, board), read($, feed)])
  return rules.compose(state, f.digests, f.live, await $.clock.now()).tiles.map(t => t.id)
}

function actions($: EngineInterface): BoardActions {
  return {
    open: id => quietly(update($, openId, now => (now === id ? '' : id))),
    close: () => quietly(update($, openId, () => '')),
    pin: id =>
      quietly((async () => {
        const f = await read($, feed)
        await change($, s => rules.togglePin(s, id, rules.threadIds(f.digests, id)))
      })()),
    expand: id =>
      quietly(update($, expanded, list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]))),
    refresh: () =>
      quietly((async () => {
        const f = await read($, feed)
        const latest = rules.byThread(f.digests).sort((a, b) => b.lastActivityMs - a.lastActivityMs).map(d => d.id)
        // A tile still closed takes no place among what a frozen board holds.
        await change($, (s, now) => rules.refresh(s, rules.notClosed(s, latest, f.digests, f.live, now), now))
      })()),
    freeze: () =>
      quietly((async () => {
        const ids = await shownIds($)
        await change($, (s, now) => rules.toggleFreeze(s, ids, now))
      })()),
    clear: () =>
      quietly((async () => {
        const ids = await shownIds($)
        // As with a tile's ×, the list of what is off the board stays folded until asked for.
        await update($, view, v => ({ ...v, showHidden: false }))
        await change($, (s, now) => rules.clear(s, ids, now))
      })()),
    undo: () => quietly(change($, s => rules.undo(s))),
    showAll: () => quietly(update($, view, v => ({ ...v, showAll: !v.showAll }))),
    showHidden: () => quietly(update($, view, v => ({ ...v, showHidden: !v.showHidden }))),
    restore: id => quietly(change($, s => rules.restore(s, id))),
    remove: id =>
      quietly((async () => {
        const f = await read($, feed)
        const group = rules.threadIds(f.digests, id)
        // Its latest reply, should a clock have run ahead of this one: only a later reply brings it back.
        const since = Math.max(0, ...f.digests.filter(d => group.includes(d.id)).map(d => d.lastReplyMs ?? d.lastActivityMs))
        await update($, view, v => ({ ...v, showHidden: false }))
        await change($, (s, now) => rules.remove(s, id, now, group, since))
      })()),
  }
}

/** `work`, or a failure if it takes over a minute: a load never shows "Loading" for good. */
async function withinMinute<T>($: EngineInterface, work: Promise<T>): Promise<T> {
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
function cloudConversation($: EngineInterface, id: string, at: number, now: number): CloudChat {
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
    readCloudConversation(engineOf($), id)
      .then(m => withinMinute($, cleanMessages(engineOf($), m)))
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

export const register: Register = (on, options) => {
  speed = speedOf(options)
  on('session.start', async ($, e, next) => {
    await syncBoard($).catch(() => undefined)
    await $.command.register({ name: 'ensemble', description: 'Open the Ensemble board of your sessions' })
    void tick($)
    $.clock.every(speed.localMs, () => void tick($))
    return next(e)
  })

  on('command.run', { command: 'ensemble' }, async $ => {
    const { isPlaced } = await openBoard($)
    return { text: isPlaced ? 'Ensemble board opened.' : 'The board cannot open here.', isTextDisplayOnly: true as const }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const E = $.ui.resolve(e)
    const [f, state] = await Promise.all([read($, feed), read($, board)])
    const { tiles } = rules.compose(rules.asBoard(state), f.digests, f.live, await $.clock.now())
    return drawBand(E, e.surface, bandOf(tiles, f.readAt), () => quietly(openBoard($)))
  })

  on('ui.render', { component: 'Pane', requestId: BOARD_PANE }, async ($, e) => {
    const E = $.ui.resolve(e)
    const [f, state, open, id, asked, seen] =
      await Promise.all([read($, feed), read($, board), read($, expanded), read($, openId), read($, view), read($, seenAt)])
    await read($, loaded) // redraw when a cloud conversation lands
    const now = await $.clock.now()
    const shown = {
      board: rules.compose(rules.asBoard(state), f.digests, f.live, now, { showAll: asked.showAll }),
      state: rules.asBoard(state),
      expanded: open,
      showAll: asked.showAll,
      showHidden: asked.showHidden,
      seenAt: seen,
      now,
      readAt: f.readAt,
      columns: e.props.bodyColumns ?? e.viewport?.columns ?? 80,
    }
    // Minimized to a small widget on the desktop app: the summary, not the grid.
    if (e.props.placement === 'widget') {
      const { tiles } = rules.compose(shown.state, f.digests, f.live, now) // the same count as the row above the prompt
      return drawBand(E, e.surface, bandOf(tiles, f.readAt), () => quietly(openBoard($)))
    }
    const digest = id ? f.digests.find(d => d.id === id) : undefined
    return drawScreen(E, e.surface, shown, actions($), digest ? await chatOf($, digest, now) : undefined)
  })
}

function bandOf(tiles: { status: string }[], readAt: number): BandView {
  return { shown: tiles.length, needYou: tiles.filter(t => t.status === 'needs-you').length, readAt }
}

/** The conversation of the tile the person opened. */
async function chatOf($: EngineInterface, d: Digest, now: number): Promise<Chat> {
  const title = d.title || 'Conversation'
  if (d.isCloud) {
    // Local only: no cloud calls, even for a cloud tile left on the board from before the switch.
    if (!speed.cloudMs) return { title, messages: [], isCut: false, state: 'failed' }
    const c = cloudConversation($, d.id, d.lastActivityMs, now)
    if (c.messages) return { title, messages: c.messages, isCut: true }
    return { title, messages: [], isCut: false, state: c.isDone ? 'failed' : 'loading' }
  }
  const convo = await readConversation(engineOf($), d.id).catch(() => undefined)
  return convo ? { title, ...convo } : { title, messages: [], isCut: false, state: 'failed' }
}
