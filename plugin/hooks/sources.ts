// The only file that reads from disk. It reads, and never writes:
//   <config root>/sessions/<pid>.json             live status of running sessions
//   <config root>/projects/<project>/<id>.jsonl   transcripts
// through Claude Code's own file API. Nothing else is opened: every
// read passes `readable`, which refuses any other path and any credential file.
// Text taken from a session is masked for secrets before it is kept or drawn.
import type { ChatMessage, Digest, Live, Question } from '../types'
import type { Engine } from './engine'
import { baseName, TITLE_RANK } from './board'
import { readCloud } from './cloud'
import { isCredentialFile, redact } from './secrets.mjs'
import { parseConversation, parseDigest, parseLive, threadIn, startedByAnother } from './transcript'

/** How many of the newest transcripts are digested each pass. */
const NEWEST = 48
/** Bytes read from the end of a transcript for its tile; widened when the last row is bigger. */
const TAILS = [384 * 1024, 2 * 1024 * 1024]
/** Bytes read from the start for the session's first prompt. */
const HEAD = 64 * 1024
/** The most text kept for one conversation; under the file API's 4 MiB a read. */
const WHOLE = 4 * 1024 * 1024 - 64 * 1024

type File = { id: string; path: string; mtimeMs: number; size: number }
type Stamp = { mtimeMs: number; size: number }
const same = (a: Stamp | undefined, b: Stamp) => !!a && a.mtimeMs === b.mtimeMs && a.size === b.size

// Kept between passes so unchanged files are not read again. A reload starts over.
const digests = new Map<string, Stamp & { digest: Digest }>()
const lives = new Map<string, Stamp & { live?: Live }>()
const heads = new Map<string, { digest: Digest; isStartedByAnother: boolean }>() // a file's start does not change
/** A session's Project thread once known (null: looked for, none): a session never changes thread. */
const threads = new Map<string, string | null>()
const paths = new Map<string, string>()

/**
 * The configuration folder (normally ~/.claude, or wherever CLAUDE_CONFIG_DIR
 * points): the one holding this session's own transcript,
 * `<root>/projects/<project>/<session>.jsonl`. Undefined for any other shape.
 */
export function rootOf(transcriptPath: string): string | undefined {
  return transcriptPath.replace(/\\/g, '/').match(/^(.+)\/projects\/[^/]+\/[^/]+\.jsonl$/)?.[1]
}

async function configRoot(io: Engine): Promise<string> {
  const root = rootOf((await io.session.info()).transcriptPath)
  if (!root) throw new Error('this session keeps no transcript, so its configuration folder is unknown')
  return root
}

const join = (...parts: string[]) => parts.join('/')

/** The path, if it is one of the two kinds of file this mod may read; else it throws. */
export function readable(root: string, path: string): string {
  const rest = path.startsWith(root + '/') ? path.slice(root.length + 1) : ''
  const isAllowed =
    (/^sessions\/\d+\.json$/.test(rest) || /^projects\/[^/]+\/[^/]+\.jsonl$/.test(rest)) &&
    !rest.includes('..') && !isCredentialFile(rest)
  if (!isAllowed) throw new Error('ensemble: refused to read a file outside its two folders')
  return path
}

/** Masked text by its original, bounded by size (replies can be long): the oldest go first. */
const masked = new Map<string, string>()
let maskedChars = 0
/** How much the masking cache holds, in characters (for tests). */
export const maskCacheChars = () => maskedChars
const MASKED_MAX_CHARS = 8_000_000
/** Text with secrets masked: by this mod's own patterns, then by Claude Code's. Never logged. */
async function clean(io: Engine, text: string): Promise<string> {
  if (!text) return text
  const hit = masked.get(text)
  if (hit !== undefined) {
    // Used again: it moves to the newest end.
    masked.delete(text)
    masked.set(text, hit)
    return hit
  }
  let out = redact(text)
  // Claude Code's own masking takes 100,000 characters a call: longer text goes in pieces cut at lines.
  const pieces: string[] = []
  for (let at = 0; at < out.length; ) {
    let end = Math.min(out.length, at + 90_000)
    const line = out.lastIndexOf('\n', end)
    if (end < out.length && line > at) end = line + 1
    pieces.push(out.slice(at, end))
    at = end
  }
  out = (await Promise.all(pieces.map(p => io.session.redact(p).catch(() => p)))).join('')
  // Another call may have stored the same text meanwhile: count it once.
  const twin = masked.get(text)
  if (twin !== undefined) {
    masked.delete(text)
    maskedChars -= text.length + twin.length
  }
  masked.set(text, out)
  maskedChars += text.length + out.length
  for (const [old, done] of masked) {
    if (maskedChars <= MASKED_MAX_CHARS || old === text) break
    masked.delete(old)
    maskedChars -= old.length + done.length
  }
  return out
}

async function cleanQuestion(io: Engine, q: Question | undefined): Promise<Question | undefined> {
  if (!q) return q
  return {
    ...q,
    question: await clean(io, q.question),
    header: q.header && (await clean(io, q.header)),
    options: await Promise.all(q.options.map(async o => ({
      ...o,
      label: await clean(io, o.label),
      description: o.description && (await clean(io, o.description)),
    }))),
    answers: await Promise.all(q.answers.map(a => clean(io, a))),
  }
}

/** Only the project folder's name is kept, masked, never the whole path. */
async function folderOf(io: Engine, cwd: string | undefined): Promise<string | undefined> {
  return cwd ? clean(io, baseName(cwd)) : undefined
}

export async function cleanDigest(io: Engine, d: Digest): Promise<Digest> {
  const out = { ...d, cwd: await folderOf(io, d.cwd), title: await clean(io, d.title), lastReply: await clean(io, d.lastReply), question: await cleanQuestion(io, d.question) }
  // A thread id is session text too: one that looks like a secret is dropped, never kept or used to group.
  // Only this mod's own patterns judge it, so a real id is never dropped by a broader masker.
  if (d.threadKey !== undefined && redact(d.threadKey) !== d.threadKey) delete out.threadKey
  return out
}

export async function cleanMessages(io: Engine, messages: ChatMessage[]): Promise<ChatMessage[]> {
  return Promise.all(messages.map(async m => ({ ...m, text: await clean(io, m.text), question: await cleanQuestion(io, m.question) })))
}

/** The config root this pass read under; every read checks against it. */
let rootDir = ''
function list(io: Engine, dir: string) {
  return io.fs.list(dir).catch(() => [])
}

/** Drop cache entries whose key is no longer seen. */
function prune<V>(cache: Map<string, V>, seen: Set<string>) {
  for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key)
}

/** Live state of every running session; a file is read again only when it changed. */
async function readLive(io: Engine, root: string): Promise<Live[]> {
  const dir = join(root, 'sessions')
  const entries = (await list(io, dir)).filter(f => f.kind === 'file' && /^\d+\.json$/.test(f.name))
  const out: Live[] = []
  for (const f of entries) {
    let hit = lives.get(f.name)
    if (!same(hit, f)) {
      const text = await io.fs.readFile(readable(root, join(dir, f.name))).catch(() => '')
      const live = parseLive(text)
      // The session's name and what it waits for are text a person or session wrote: mask them too.
      if (live?.name) live.name = await clean(io, live.name)
      if (live?.waitingFor) live.waitingFor = await clean(io, live.waitingFor)
      if (live) live.cwd = await folderOf(io, live.cwd)
      hit = { mtimeMs: f.mtimeMs, size: f.size, live }
      lives.set(f.name, hit)
    }
    if (hit?.live) out.push(hit.live)
  }
  prune(lives, new Set(entries.map(f => f.name)))
  return out
}

/** Every top-level transcript, newest first. Subagent transcripts live in subfolders and are skipped. */
async function transcripts(io: Engine, root: string): Promise<File[]> {
  const projects = join(root, 'projects')
  const files: File[] = []
  for (const p of await list(io, projects)) {
    if (p.kind !== 'dir') continue
    for (const f of await list(io, join(projects, p.name))) {
      if (f.kind !== 'file' || !f.name.endsWith('.jsonl') || f.size === 0) continue
      files.push({ id: f.name.slice(0, -'.jsonl'.length), path: join(projects, p.name, f.name), mtimeMs: f.mtimeMs, size: f.size })
    }
  }
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

const isEmpty = (d: Digest) => d.endedWith === 'unknown' && !d.lastReply && !d.question

/** A session another started: its first wake can sit past its start: its middle is searched once, in steps, this far at most. */
const DEEP_STEP = 1024 * 1024
const DEEP_MAX = 16 * 1024 * 1024
/** How many such searches one pass may run; the rest wait for the next pass. */
const DEEP_PER_PASS = 4
let deepLeft = DEEP_PER_PASS

/** The thread of a session another started, from its first wake row between `from` and `to`. */
async function deepThread(io: Engine, f: File, from: number, to: number): Promise<string | undefined> {
  for (let at = from; at < to && at < from + DEEP_MAX; at += DEEP_STEP) {
    // Each step starts a little early, so a row cut at the edge of one is whole in the next.
    // The last runs a little into the end already read, whose first line that read cut.
    const start = Math.max(0, at - HEAD)
    const stop = Math.min(f.size, at + DEEP_STEP >= to ? to + HEAD : at + DEEP_STEP)
    const key = threadIn(await io.fs.readFile(readable(rootDir, f.path), { offset: start, length: stop - start }))
    if (key) return key
  }
  return undefined
}

async function digestOf(io: Engine, f: File): Promise<Digest> {
  const cached = digests.get(f.id)
  if (same(cached, f)) return cached!.digest

  // Read the end; if one huge last row filled it, widen once before giving up.
  let digest: Digest | undefined
  let offset = 0
  for (const tail of TAILS) {
    offset = Math.max(0, f.size - tail)
    digest = parseDigest(f.id, await io.fs.readFile(readable(rootDir, f.path), { offset, length: f.size - offset }), { isTail: offset > 0 })
    if (!isEmpty(digest) || offset === 0) break
  }
  if (!digest || isEmpty(digest)) {
    // Still nothing whole to read: keep what the last pass knew, with the new time.
    if (cached) digest = { ...cached.digest, lastActivityMs: Math.max(cached.digest.lastActivityMs, f.mtimeMs) }
    else digest = digest ?? parseDigest(f.id, '')
  }

  let isDeferred = false // a search for its thread waits for a later pass
  // A run is a program's only when its very first prompt was, so a tail alone cannot say.
  const needsStart = offset > 0 && digest.isFromProgram === true
  let startFromProgram = false
  if (offset > 0 && ((digest.titleFrom !== 'custom' && digest.titleFrom !== 'ai') || !digest.threadKey || needsStart)) {
    // The tail holds no set title, and a prompt there is a later one: the first prompt names the session.
    // The first wake, near the start, names the thread when no later one is in the tail.
    let held = heads.get(f.id)
    if (!held) {
      const text = await io.fs.readFile(readable(rootDir, f.path), { offset: 0, length: HEAD })
      held = { digest: parseDigest(f.id, text), isStartedByAnother: startedByAnother(text) }
      heads.set(f.id, held)
    }
    const head = held.digest
    startFromProgram = head.isFromProgram === true
    if (digest.titleFrom !== 'custom' && digest.titleFrom !== 'ai' && head.titleFrom !== 'none' &&
      TITLE_RANK[head.titleFrom] >= TITLE_RANK[digest.titleFrom]) {
      digest = { ...digest, title: head.title, titleFrom: head.titleFrom }
    }
    let threadKey = digest.threadKey ?? threads.get(f.id) ?? head.threadKey
    // A thread's first session is started by another session, and is woken (and named) only later.
    if (!threadKey && held.isStartedByAnother && !threads.has(f.id)) {
      if (deepLeft <= 0) isDeferred = true
      else {
        deepLeft--
        threadKey = await deepThread(io, f, HEAD, offset)
      }
    }
    if (threadKey) digest = { ...digest, threadKey }
    else if (!isDeferred) threads.set(f.id, null)
  }
  if (needsStart && !startFromProgram) {
    const { isFromProgram: _drop, ...rest } = digest
    digest = rest
  }
  if (digest.threadKey) threads.set(f.id, digest.threadKey)
  if (!digest.lastActivityMs) digest = { ...digest, lastActivityMs: f.mtimeMs }
  digest = await cleanDigest(io, digest)
  // Not kept when its search waits, so the next pass reads it again.
  if (!isDeferred) digests.set(f.id, { mtimeMs: f.mtimeMs, size: f.size, digest })
  return digest
}

/**
 * One pass: the live state, and digests of the newest transcripts plus any
 * `wanted` ids (pinned ones) and running sessions that are older.
 */
export async function readFeed(io: Engine, wanted: string[], cloudMs?: number): Promise<{ digests: Digest[]; live: Live[] }> {
  const root = await configRoot(io)
  rootDir = root
  deepLeft = DEEP_PER_PASS
  const now = await io.clock.now()
  const [live, files, cloud] = await Promise.all([
    readLive(io, root),
    transcripts(io, root),
    // Never waits on the remote tools: the last cloud pass's digests, read in the background.
    Promise.all(readCloud(io, now, cloudMs).map(d => cleanDigest(io, d))).catch(() => [] as Digest[]),
  ])
  paths.clear()
  for (const f of files) paths.set(f.id, f.path)

  const want = new Set(wanted)
  const liveIds = new Set(live.map(l => l.sessionId))
  const picked = files.filter((f, i) => i < NEWEST || want.has(f.id) || liveIds.has(f.id))
  const out: Digest[] = []
  for (const f of picked) {
    try {
      out.push(await digestOf(io, f))
    } catch {
      // A file that vanished or cannot be read is left off this pass.
    }
  }
  const seen = new Set(picked.map(f => f.id))
  prune(digests, seen)
  prune(heads, seen)
  prune(threads, seen)
  return { digests: [...out, ...cloud], live }
}

/**
 * The end of a transcript, kept as whole rows and read on by what is appended.
 * Positions count bytes: a cut can fall inside a character, and a newline byte
 * never does, so rows are split on it before any text is decoded.
 */
export type Tail = {
  bytes: number // where the next read starts
  needsLineStart: boolean // the next bytes begin inside a row: skip to its end
  isCut: boolean // older rows were left out
  rows: { text: string; size: number }[]
  total: number // bytes held in rows
}

export function startTail(size: number, limit = WHOLE): Tail {
  const offset = Math.max(0, size - limit)
  // Start one byte early: if the cut lands exactly on a row's start, skipping to the
  // first newline then lands on that row instead of dropping it.
  return { bytes: Math.max(0, offset - 1), needsLineStart: offset > 0, isCut: offset > 0, rows: [], total: 0 }
}

const decoder = new TextDecoder()
const NEWLINE = 10

/** Take in `chunk`, read at `t.bytes`; `isFull` when it was a whole window. Pure: answers a new Tail, or `t` when nothing could be taken yet. */
export function takeBytes(t: Tail, chunk: Uint8Array, isFull: boolean, limit = WHOLE): Tail {
  let start = 0
  if (t.needsLineStart) {
    const end = chunk.indexOf(NEWLINE)
    if (end < 0) return isFull ? { ...t, bytes: t.bytes + chunk.length } : t
    start = end + 1
  }
  const last = chunk.lastIndexOf(NEWLINE)
  if (last < start) {
    // No whole row after `start`. A window with no newline at all is one row too big to show: step past it.
    if (isFull && start === 0) return { ...t, bytes: t.bytes + chunk.length, needsLineStart: true, isCut: true }
    return start > 0 ? { ...t, bytes: t.bytes + start, needsLineStart: false } : t
  }
  const rows = [...t.rows]
  let total = t.total
  let at = start
  while (at <= last) {
    const end = chunk.indexOf(NEWLINE, at)
    const size = end - at + 1
    rows.push({ text: decoder.decode(chunk.subarray(at, end)), size })
    total += size
    at = end + 1
  }
  let isCut = t.isCut
  while (total > limit && rows.length > 0) {
    total -= rows.shift()!.size
    isCut = true
  }
  return { bytes: t.bytes + last + 1, needsLineStart: false, isCut, rows, total }
}

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** The conversation open in the side panel. */
let open: { id: string; path: string; tail: Tail; messages: ChatMessage[] } | undefined

/** The conversation of one session, for the side panel; `isCut` when older text was left out. */
export async function readConversation(io: Engine, id: string): Promise<{ messages: ChatMessage[]; isCut: boolean }> {
  const path = paths.get(id)
  if (!path) return { messages: [], isCut: false }
  const { size } = await io.fs.stat(readable(rootDir, path))

  let o = open
  if (!o || o.id !== id || o.path !== path || size < o.tail.bytes) {
    o = { id, path, tail: startTail(size), messages: [] }
  }
  let tail = o.tail
  // Catch up a few windows at most per draw; the rest comes on the next one.
  for (let round = 0; round < 4 && size > tail.bytes; round++) {
    const length = Math.min(size - tail.bytes, WHOLE)
    const got = await io.fs.readFile(readable(rootDir, path), { offset: tail.bytes, length, as: 'bytes' })
    const chunk = bytesOf(got.base64)
    if (chunk.length === 0) break // the file changed under the read: try again next draw
    const next = takeBytes(tail, chunk, chunk.length >= WHOLE)
    if (next === tail) break
    tail = next
  }
  if (tail !== o.tail) {
    o = { ...o, tail, messages: await cleanMessages(io, parseConversation(tail.rows.map(r => r.text).join('\n'))) }
  }
  open = o
  return { messages: o.messages, isCut: o.tail.isCut }
}
