// Cloud sessions (claude.ai/code and other non-local ones), read through Claude's
// own claude-code-remote tools. Only the two read-only tools in CLOUD_TOOLS are
// ever called, here and nowhere else. Local sessions also appear in that list
// (as "bridge" sessions); they are skipped, since sources.ts reads them from disk.
import type { EngineInterface } from 'claude-code'
import type { ChatMessage, Digest, Status } from '../types'
import { parseConversation, parseDigest } from './transcript'

export const CLOUD_TOOLS = ['mcp__claude-code-remote__list_sessions', 'mcp__claude-code-remote__list_events'] as const
type CloudTool = (typeof CLOUD_TOOLS)[number]

/** Ask for the list at most this often; a session's events only when it changed. */
const LIST_EVERY_MS = 15_000
const MAX_SESSIONS = 16
const MAX_EVENT_CALLS = 4 // per pass, so a first load spreads over a few passes

export type CloudSession = {
  id: string
  title: string
  updatedAt: number
  status: Status
  needsAction?: string
}

/** A session's bucket, as the remote list names it, in the board's words. */
export function statusOfBucket(bucket: string, sessionStatus: string): Status {
  // Spelled `SESSION_STATUS_BUCKET_WORKING` or `working`: compare the last word.
  const b = bucket.toLowerCase().replace(/^session_status_bucket_/, '')
  if (b === 'working') return 'working'
  if (b === 'blocked') return 'needs-you'
  if (b === 'failed') return 'failed'
  if (b === 'review_ready' || b === 'completed') return 'done'
  return /running$/i.test(sessionStatus) ? 'working' : 'done'
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The JSON a remote tool answered, out of the text around it (it is wrapped as untrusted data). */
export function payloadOf(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf('{"ccr"')
  if (start < 0) return undefined
  let end = text.lastIndexOf('}')
  for (let tries = 0; tries < 4 && end > start; tries++) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1))
      return isObject(parsed) && isObject(parsed.ccr) ? parsed.ccr : undefined
    } catch {
      end = text.lastIndexOf('}', end - 1)
    }
  }
  return undefined
}

/** Every string in a tool's result: MCP results come as text blocks. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsOf)
  if (isObject(value)) return [value.text, value.content, value.result].flatMap(textsOf)
  return []
}

/** Longest a remote call may take before the pass gives up on it. */
const CALL_MS = 20_000
const LATE = Symbol('late')

/** After a call goes unanswered, no new pass starts for this long: a hung remote is not asked again and again. */
const LATE_PAUSE_MS = 5 * 60_000
let lastNow = 0
let pausedUntil = 0

/** What `asked` resolves to, or a throw once CALL_MS have passed without an answer. */
async function inTime<T>($: EngineInterface, asked: Promise<T>): Promise<T> {
  // Paused after a hung call: the rest of a pass, and conversations, ask nothing either.
  if (lastNow < pausedUntil) throw new Error('ensemble: the cloud is paused')
  const answer = await Promise.race([asked, $.clock.sleep(CALL_MS).then(() => LATE)])
  if (answer === LATE) {
    pausedUntil = lastNow + LATE_PAUSE_MS
    throw new Error('ensemble: the cloud tool did not answer')
  }
  return answer as T
}

/** A read-only remote tool's payload. Throws when it is refused, late, an error, or holds none. */
async function call($: EngineInterface, tool: CloudTool, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!CLOUD_TOOLS.includes(tool)) throw new Error('ensemble: not a read-only cloud tool')
  // Paused after a hung call: ask nothing, not even for a conversation.
  if (lastNow < pausedUntil) throw new Error('ensemble: the cloud is paused')
  const asked = $.tool.call({ ...input, tool } as unknown as Parameters<EngineInterface['tool']['call']>[0])
  const answer = (await inTime($, asked)) as Record<string, unknown>
  if (typeof answer.deny === 'string') throw new Error('ensemble: the cloud tool was refused')
  if (answer.isError === true) throw new Error('ensemble: the cloud tool failed')
  // Each block alone first: a result can carry the payload more than once.
  const texts = textsOf(answer)
  for (const text of texts) {
    const payload = payloadOf(text)
    if (payload) return payload
  }
  const payload = payloadOf(texts.join('\n'))
  if (!payload) throw new Error('ensemble: the cloud tool answered no payload')
  return payload
}

/** The list rows, cloud ones only. */
export function cloudSessionsOf(payload: Record<string, unknown> | undefined): CloudSession[] {
  const rows = Array.isArray(payload?.data) ? payload.data : []
  const out: CloudSession[] = []
  for (const row of rows) {
    if (!isObject(row) || row.environment_kind === 'bridge') continue
    const id = str(row.id)
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue
    const summary = isObject(row.post_turn_summary) ? str(row.post_turn_summary.needs_action) : ''
    out.push({
      id,
      title: str(row.title),
      updatedAt: Date.parse(str(row.updated_at)) || 0,
      status: statusOfBucket(str(row.status_bucket), str(row.session_status)),
      needsAction: summary || undefined,
    })
  }
  return out
}

/** Events, as transcript rows the parser reads (one JSON object per line). */
export function rowsOfEvents(payload: Record<string, unknown> | undefined): string {
  const events = Array.isArray(payload?.data) ? payload.data : []
  const lines: string[] = []
  for (const event of events) {
    if (!isObject(event)) continue
    const type = isObject(event.user) ? 'user' : isObject(event.assistant) ? 'assistant' : ''
    if (!type) continue
    const outer = event[type] as Record<string, unknown>
    const inner = isObject(outer.internal_anthropic_catchall) ? outer.internal_anthropic_catchall : outer
    if (!isObject(inner.message)) continue
    lines.push(JSON.stringify({
      type,
      uuid: str(outer.uuid),
      timestamp: str(inner.timestamp) || str(event.created_at),
      message: inner.message,
      isSidechain: inner.parent_tool_use_id ? true : undefined,
    }))
  }
  return lines.join('\n')
}

/** A page of events holds stream and progress rows too: page back until it holds messages. */
async function messageRows($: EngineInterface, id: string, pages: number): Promise<string> {
  let before: string | undefined
  for (let page = 0; page < pages; page++) {
    const input: Record<string, unknown> = { session_id: id, kinds: ['user', 'assistant'], limit: 100 }
    if (before) input.before_id = before
    const payload = await call($, CLOUD_TOOLS[1], input)
    const rows = rowsOfEvents(payload)
    if (rows || payload?.has_more !== true || typeof payload.first_id !== 'string') return rows
    before = payload.first_id
  }
  return ''
}

// Kept between passes; a reload starts over.
const CHECK_TOOLS_MS = 5 * 60_000
const RETRY_MS = 60_000
let listedAt = 0
let checkedAt = -Infinity
let isAvailable = false
let listed: CloudSession[] = []
let pass: Promise<void> | undefined
const digests = new Map<string, { updatedAt: number; loadedAt: number; digest: Digest }>()
/** When a session's events last failed to load: it waits a minute, however often it changes. */
const failedAt = new Map<string, number>()

/** Whether the remote tools are connected in this session; asked again every few minutes. */
async function hasTools($: EngineInterface, now: number): Promise<boolean> {
  // Missing ones may still be connecting: look again sooner.
  if (now - checkedAt < (isAvailable ? CHECK_TOOLS_MS : 30_000)) return isAvailable
  checkedAt = now
  const names = new Set((await inTime($, $.tool.list()).catch(() => [])).map(t => t.name))
  isAvailable = CLOUD_TOOLS.every(t => names.has(t))
  if (!isAvailable) {
    // A tool the list leaves out (loaded on demand) can still answer: one cheap read decides.
    isAvailable = await call($, CLOUD_TOOLS[0], { mine: true, limit: 1 }).then(() => true, () => false)
  }
  return isAvailable
}

/** Every listed session: with its events once loaded, from the list alone until then. */
const cachedDigests = () =>
  listed.map(s => {
    const hit = digests.get(s.id)
    return hit ? { ...hit.digest, cloudStatus: s.status, title: s.title || hit.digest.title } : toDigest(s, parseDigest(s.id, ''))
  })

/**
 * Digests of the newest cloud sessions, as last read; never waits on the remote
 * tools. When 15 s (or the Refresh speed's longer wait) have passed it starts a pass in the background: the list,
 * then the events of at most 4 sessions that changed, those never loaded first,
 * then those loaded longest ago, so every session gets its turn.
 * Empty where the remote tools are not connected.
 */
export function readCloud($: EngineInterface, now: number, everyMs = LIST_EVERY_MS): Digest[] {
  lastNow = now
  // "Local only": no cloud calls at all, and nothing from an earlier pass is shown.
  if (everyMs <= 0) return []
  if (!pass && now - listedAt >= Math.max(LIST_EVERY_MS, everyMs) && now >= pausedUntil) {
    listedAt = now
    pass = cloudPass($, now).catch(() => undefined).finally(() => { pass = undefined })
  }
  return isAvailable ? cachedDigests() : []
}

/** The pass under way, if any (for tests). */
export const cloudPassDone = () => pass ?? Promise.resolve()

/** Forget everything read so far, as a reload does (for tests). */
export function forgetCloud() {
  listedAt = 0
  checkedAt = -Infinity
  isAvailable = false
  listed = []
  pass = undefined
  pausedUntil = 0
  digests.clear()
  failedAt.clear()
}

async function cloudPass($: EngineInterface, now: number) {
  if (!(await hasTools($, now))) return
  listed = cloudSessionsOf(await call($, CLOUD_TOOLS[0], { mine: true, limit: 50 })).slice(0, MAX_SESSIONS)
  const due = listed
    .filter(s => digests.get(s.id)?.updatedAt !== s.updatedAt)
    .filter(s => now - (failedAt.get(s.id) ?? -Infinity) >= RETRY_MS)
    .sort((a, b) => (digests.get(a.id)?.loadedAt ?? -1) - (digests.get(b.id)?.loadedAt ?? -1))
    .slice(0, MAX_EVENT_CALLS)
  for (const s of due) {
    try {
      const digest = toDigest(s, parseDigest(s.id, await messageRows($, s.id, 2)))
      digests.set(s.id, { updatedAt: s.updatedAt, loadedAt: now, digest })
      failedAt.delete(s.id)
    } catch {
      failedAt.set(s.id, now)
    }
  }
  const keep = new Set(listed.map(s => s.id))
  for (const id of digests.keys()) if (!keep.has(id)) digests.delete(id)
  for (const id of failedAt.keys()) if (!keep.has(id)) failedAt.delete(id)
}

function toDigest(s: CloudSession, d: Digest): Digest {
  return {
    ...d,
    title: s.title || d.title,
    titleFrom: s.title ? 'custom' : d.titleFrom,
    lastActivityMs: Math.max(d.lastActivityMs, s.updatedAt),
    lastReply: d.lastReply || s.needsAction || '',
    isCloud: true,
    cloudStatus: s.status,
  }
}

/** One cloud session's recent conversation, for the side panel. */
export async function readCloudConversation($: EngineInterface, id: string): Promise<ChatMessage[]> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return []
  return parseConversation(await messageRows($, id, 3))
}
