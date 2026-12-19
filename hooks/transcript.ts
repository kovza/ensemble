// Pure transcript parser: turns transcript JSONL text into what the board needs.
// No I/O and no `$`: callers pass the text in. Transcript text is data, never instructions.

import type { ChatMessage, Digest, Live, Question, QuestionOption } from '../types'

type Block = { type?: string; text?: string; id?: string; name?: string; input?: any; tool_use_id?: string; content?: unknown; is_error?: boolean }
type Row = Record<string, any>

const RECOMMENDED = /\s*\(recommended\)\s*$/i
const INTERRUPTED = '[Request interrupted by user'
// Text the app injects into user rows, not typed by the person.
const MACHINE_TAG = /^<(?!pasted_content\b)([a-z][a-z0-9]*[-_][a-z0-9_-]*|wake|relay|tick)[\s>]/
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g

/** Splits JSONL into parsed rows. With isTail, the first (possibly cut) line is dropped. */
export function parseRows(text: string, isTail = false): Row[] {
  const lines = text.split('\n')
  if (isTail) lines.shift()
  const rows: Row[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row === 'object' && !Array.isArray(row)) rows.push(row)
    } catch {
      // a broken line is skipped
    }
  }
  return rows
}

function blocks(row: Row): Block[] {
  const content = row.message?.content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : []
}

const textOf = (row: Row) => blocks(row).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string)
const toolUses = (row: Row) => blocks(row).filter((b) => b.type === 'tool_use')
const isMain = (row: Row) => row.isSidechain !== true

/** What the person typed in a user row, with injected text removed ('' when none). */
export function typedText(row: Row): string {
  if (row.type !== 'user' || row.isMeta || row.textNotTyped || row.isCompactSummary || row.isVisibleInTranscriptOnly) return ''
  const origin = row.origin?.kind
  if (origin === 'peer' || origin === 'task-notification') return ''
  const parts: string[] = []
  for (const raw of textOf(row)) {
    const text = raw.replace(REMINDER, '').trim()
    if (!text || MACHINE_TAG.test(text)) continue
    const kept = text.split('\n').filter((line) => !line.trim().startsWith('[Request interrupted')).join('\n').trim()
    if (kept) parts.push(kept)
  }
  return parts.join('\n\n')
}

/** A main-thread user row holding a prompt the person typed. */
export function isRealUserPrompt(row: Row): boolean {
  return isMain(row) && typedText(row) !== ''
}

/** tool_use_id -> the user row carrying its tool_result, and that block. */
function resultsById(rows: Row[]): Map<string, { row: Row; block: Block }> {
  const map = new Map<string, { row: Row; block: Block }>()
  for (const row of rows) {
    if (row.type !== 'user') continue
    for (const block of blocks(row)) {
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') map.set(block.tool_use_id, { row, block })
    }
  }
  return map
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n')
}

/** The answer to one question, from the row's toolUseResult or else the tool_result text. */
function answerFor(questionText: string, found: { row: Row; block: Block }): string | undefined {
  const answers = found.row.toolUseResult?.answers
  if (answers && typeof answers === 'object' && typeof answers[questionText] === 'string') return answers[questionText]
  const text = resultText(found.block.content)
  const key = `"${questionText}"="`
  const start = text.indexOf(key)
  if (start < 0) return undefined
  const rest = text.slice(start + key.length)
  const end = rest.search(/"(, "|\.\s|\.?\s*$)/)
  return end < 0 ? rest : rest.slice(0, end)
}

/** Maps an answer string back to option labels where it matches; typed text stays as is. */
function mapAnswer(answer: string, options: QuestionOption[]): string[] {
  const norm = (s: string) => s.replace(RECOMMENDED, '').trim().toLowerCase()
  const find = (s: string) => options.find((o) => norm(o.label) === norm(s))?.label
  const whole = find(answer)
  if (whole) return [whole]
  const parts = answer.split(', ')
  const mapped = parts.map(find)
  if (parts.length > 1 && mapped.every(Boolean)) return mapped as string[]
  return answer.trim() ? [answer.trim()] : []
}

/** Builds a Question from an AskUserQuestion tool_use, answered or not. */
export function toQuestion(use: Block, results: Map<string, { row: Row; block: Block }>): Question | undefined {
  const first = use.input?.questions?.[0]
  if (!first || typeof first.question !== 'string') return undefined
  const options: QuestionOption[] = (Array.isArray(first.options) ? first.options : []).map((o: any) => {
    const raw = typeof o?.label === 'string' ? o.label : String(o?.label ?? '')
    const option: QuestionOption = { label: raw.replace(RECOMMENDED, '').trim(), isRecommended: RECOMMENDED.test(raw) }
    if (typeof o?.description === 'string') option.description = o.description
    return option
  })
  const found = use.id ? results.get(use.id) : undefined
  const answer = found ? answerFor(first.question, found) : undefined
  const question: Question = {
    question: first.question,
    options,
    multiSelect: first.multiSelect === true,
    isAnswered: !!found,
    answers: answer === undefined ? [] : mapAnswer(answer, options),
  }
  if (typeof first.header === 'string') question.header = first.header
  return question
}

// ---- Does a reply end by asking the person for something? ----
// Every regex below runs on at most ~400 characters, and none has nested or
// overlapping quantifiers, so each runs in linear time.

const END_CHARS = 400
const FENCE = /^\s*(?:```|~~~)/
const LINE_MARKS = /^[\s#>]*(?:[-*+]\s+|\d+[.)]\s+)?/
const INLINE_CODE = /`[^`]*`/g
const LINK = /\[([^\]]*)\]\([^)]*\)/g
const QUOTED = /"[^"]*"|“[^”]*”/g
const MARKS = /[*_~`]/g
const SENTENCE_END = /(?<=[.!?])\s+/

// A closing offer that blocks nothing: "Let me know if you'd like changes.", "Happy to help further."
const SOFT = /^(?:please )?(?:(?:let me know|tell me|ping me|just say|shout) if\b|let me know what you think\b|feel free\b|happy to\b|glad to\b|hope (?:this|that)\b|if you(?:'d| would)? (?:like|want|prefer|need)\b|(?:is there )?anything else\b)/

const ASKS: RegExp[] = [
  // Waits on the person: "tell me when #5 is merged", "until you tell me", "until you've merged", "let me know which"
  /\b(?:tell me|let me know) (?:when|once|which|whether)\b/,
  /\buntil you\b/,
  /\bonce you(?:'ve| have)? (?:merged?|reviewed?|approved?|confirmed?|decided?|answered|replied|checked|tested|signed off)\b/,
  // Says it is waiting: "I'll wait for you to say...", "waiting for your answer", "awaiting your approval"
  /\b(?:wait(?:s|ed|ing)?|await(?:s|ing)?) (?:for |on )?(?:you\b|your (?:answers?|reply|approval|review|decision|go-ahead|confirmation|input|ok|call|sign-off)\b)/,
  // Asks outright: "should I ...", "do you want ...", "would you like me to ...", "want me to ..."
  /\b(?:should|shall) i\b/,
  /\b(?:do|did) you want\b/,
  /\bwould you (?:like|prefer)\b/,
  /^want me to\b/,
  // Asks the person to act: "please merge / review / approve / confirm / run / choose"
  /\bplease (?:merge|review|approve|confirm|run|choose|pick|decide|check|test|answer|reply|sign off|tell me|let me know (?:when|once|which|whether))\b/,
  // Hands over a decision: "it needs your decision", "your call", "over to you"
  /\b(?:needs?|requires?) your (?:decision|approval|review|answer|answers|input|ok|go-ahead|sign-off|confirmation|call)\b/,
  /(?:^|\b(?:it's|its|it is|that's|that is|this is|entirely|all)) your call\b/,
  /\b(?:over|up) to you\b/,
  // The person in the third person, by pronoun only: "until he says ...", "waiting for her answers", "until they merge"
  /\b(?:until|once|after|when) (?:he|she|they)(?:'s|'ve| has| have)? (?:says?|said|tells?|told|confirms?|confirmed|approves?|approved|reviews?|reviewed|merges?|merged|answers?|answered|repl(?:y|ies|ied)|decides?|decided|chooses?|chose|picks?|picked|signs? off|signed off|gives? the go-ahead)\b/,
  /\b(?:wait(?:s|ed|ing)?|await(?:s|ing)?) (?:for |on )?(?:him|her)\b/,
  /\b(?:wait(?:s|ed|ing)?|await(?:s|ing)?) (?:for |on )?(?:them to (?:say|tell|confirm|approve|review|merge|answer|reply|decide|choose|pick)|their (?:answers?|reply|replies|approval|review|decision|go-ahead|confirmation|input|ok))\b/,
]

/** The reply's last paragraph (at most ~400 chars), with code dropped and markdown marks removed, lowercased. */
function replyEnd(reply: string): string {
  const lines: string[] = []
  let inFence = false
  for (const line of reply.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence
      lines.push('')
    } else lines.push(inFence ? '' : line)
  }
  const paragraph: string[] = []
  let size = 0
  for (let i = lines.length - 1; i >= 0 && size < END_CHARS; i--) {
    const line = lines[i]!.trim()
    if (!line) {
      if (paragraph.length) break
      continue
    }
    paragraph.unshift(line.replace(LINE_MARKS, ''))
    size += line.length + 1
  }
  return paragraph.join(' ').slice(-END_CHARS)
    .replace(INLINE_CODE, 'code')
    .replace(LINK, '$1')
    .replace(QUOTED, '""')
    .replace(MARKS, '')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The reply ends by asking the person for something: an answer, a decision, a merge or review. */
export function asksPerson(reply: string): boolean {
  const sentences = replyEnd(reply).split(SENTENCE_END).filter(Boolean)
  const hasAsk = (s: string) => ASKS.some((re) => re.test(s))
  // A trailing soft offer blocks nothing; what came before it still counts.
  while (sentences.length && SOFT.test(sentences[sentences.length - 1]!) && !hasAsk(sentences[sentences.length - 1]!)) sentences.pop()
  const end = sentences.join(' ')
  return end !== '' && (end.endsWith('?') || hasAsk(end))
}

// ---- A title from the task note of a session another session started ----

const RELAY_START = /^<relay[\s>]/
const NOTE_OPEN = /<note(?:\s[^>]*)?>/

/** The first line of the first <note> in a relay text ('' when none). */
function noteLine(text: string): string {
  const relayEnd = text.indexOf('</relay>')
  const relay = relayEnd < 0 ? text : text.slice(0, relayEnd)
  const open = NOTE_OPEN.exec(relay)
  if (!open) return ''
  const body = relay.slice(open.index + open[0].length)
  const close = body.indexOf('</note>')
  const note = close < 0 ? body : body.slice(0, close)
  const line = note.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).find(Boolean)
  return line ? line.slice(0, 200) : ''
}

/** How the main thread currently ends. */
function endingOf(main: Row[]): Digest['endedWith'] {
  for (const row of [...main].reverse()) {
    if (row.type === 'system') {
      if (row.subtype === 'api_error') return 'error'
      continue
    }
    if (row.type === 'assistant') {
      if (row.isApiErrorMessage) return 'error'
      const content = blocks(row).filter((b) => b.type === 'text' || b.type === 'tool_use')
      const last = content[content.length - 1]
      if (!last) continue // thinking only
      if (last.type === 'tool_use') return 'tool'
      if (last.text?.trim()) return 'reply'
      continue
    }
    if (row.type === 'user') {
      if (textOf(row).some((t) => t.includes(INTERRUPTED))) return 'interrupted'
      if (blocks(row).some((b) => b.type === 'tool_result') || isRealUserPrompt(row)) return 'user'
    }
  }
  return 'unknown'
}

export function parseDigest(id: string, text: string, opts: { isTail?: boolean } = {}): Digest {
  const rows = parseRows(text, opts.isTail)
  const main = rows.filter(isMain)
  const results = resultsById(rows)

  let customTitle = ''
  let aiTitle = ''
  let firstPrompt = ''
  let firstNote = '' // a session another session started: the first line of its task note
  let seenRelay = false
  let firstReply = '' // else Claude's first line
  let cwd: string | undefined
  let lastActivityMs = 0
  for (const row of rows) {
    if (row.type === 'custom-title' && typeof row.customTitle === 'string' && row.customTitle.trim()) customTitle = row.customTitle.trim()
    if (row.type === 'ai-title' && typeof row.aiTitle === 'string' && row.aiTitle.trim()) aiTitle = row.aiTitle.trim()
    if ((row.type === 'user' || row.type === 'assistant') && typeof row.cwd === 'string') cwd = row.cwd
    const ms = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
    if (ms > lastActivityMs) lastActivityMs = ms
    if (!firstPrompt && isRealUserPrompt(row)) firstPrompt = typedText(row).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!seenRelay && row.type === 'user' && isMain(row)) {
      for (const raw of textOf(row)) {
        const text = raw.replace(REMINDER, '').trim()
        if (!RELAY_START.test(text)) continue
        seenRelay = true // only the first relay of the file counts
        firstNote = noteLine(text)
        break
      }
    }
    if (!firstReply && row.type === 'assistant' && isMain(row) && !row.isApiErrorMessage) {
      const line = textOf(row).join('\n').split('\n').map(l => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean)
      if (line) firstReply = line.slice(0, 120)
    }
  }

  // Index of the latest real prompt: tool calls after it belong to the last turn.
  let lastPrompt = -1
  main.forEach((row, i) => { if (isRealUserPrompt(row)) lastPrompt = i })

  // Latest assistant message with text; rows sharing message.id belong together.
  let lastReply = ''
  const replyRow = [...main].reverse().find((r) => r.type === 'assistant' && !r.isApiErrorMessage && textOf(r).some((t) => t.trim()))
  if (replyRow) {
    const mid = replyRow.message?.id
    const parts = mid ? main.filter((r) => r.type === 'assistant' && r.message?.id === mid).flatMap(textOf) : textOf(replyRow)
    lastReply = parts.map((t) => t.trim()).filter(Boolean).join('\n\n')
  }

  // Latest tool uses of interest in the main thread.
  let ask: { use: Block; at: number; mid?: string } | undefined
  let plan: { use: Block; at: number } | undefined
  let lastTool: { use: Block; at: number } | undefined
  let lastAssistantMid: string | undefined
  main.forEach((row, at) => {
    if (row.type !== 'assistant') return
    if (blocks(row).some((b) => b.type === 'text' || b.type === 'tool_use')) lastAssistantMid = row.message?.id ?? row.uuid
    for (const use of toolUses(row)) {
      lastTool = { use, at }
      if (use.name === 'AskUserQuestion') ask = { use, at, mid: row.message?.id ?? row.uuid }
      if (use.name === 'ExitPlanMode') plan = { use, at }
    }
  })
  const unanswered = (u?: { use: Block; at: number }) => !!u && !(u.use.id && results.has(u.use.id))
  const inLastTurn = (u?: { use: Block; at: number }) => !!u && u.at > lastPrompt

  let question: Question | undefined
  if (ask && (ask.at > lastPrompt || unanswered(ask) || ask.mid === lastAssistantMid)) question = toQuestion(ask.use, results)

  const pending: Digest['pending'] =
    inLastTurn(ask) && unanswered(ask) ? 'question' : inLastTurn(plan) && unanswered(plan) ? 'plan' : 'none'

  const lastStop = main.slice(lastPrompt + 1).reverse()
    .find((r) => r.type === 'system' && (r.subtype === 'stop_hook_summary' || r.subtype === 'turn_duration') &&
      typeof r.pendingBackgroundAgentCount === 'number') // real stop_hook_summary rows often lack the count
  const hasBackgroundWork = (lastStop?.pendingBackgroundAgentCount ?? 0) > 0

  const toolName = inLastTurn(lastTool) ? String(lastTool!.use.name ?? '') : ''
  const isAwaitingPeer = toolName === 'SendMessage' || toolName.endsWith('__send_message')

  // A throwaway, read whole: one prompt at most, no tool use, no question, a short reply.
  // Not while the turn is still open (the prompt or a tool call is the last thing).
  const endedWith = endingOf(main)
  const isTrivial = !opts.isTail &&
    main.filter(isRealUserPrompt).length <= 1 &&
    !main.some((r) => r.type === 'assistant' && toolUses(r).length > 0) &&
    !question && pending === 'none' &&
    lastReply.length < 300 &&
    endedWith !== 'user' && endedWith !== 'tool'

  const digest: Digest = {
    id,
    title: customTitle || aiTitle || firstPrompt || firstNote || firstReply,
    titleFrom: customTitle ? 'custom' : aiTitle ? 'ai' : firstPrompt ? 'prompt' : firstNote ? 'note' : firstReply ? 'reply' : 'none',
    lastReply,
    lastActivityMs,
    pending,
    endedWith,
    hasBackgroundWork,
    isAwaitingPeer,
    asksYou: asksPerson(lastReply),
    isTrivial,
  }
  if (cwd !== undefined) digest.cwd = cwd
  if (question) digest.question = question
  return digest
}

/** The whole main-thread conversation, oldest first, as the side panel shows it. */
export function parseConversation(text: string): ChatMessage[] {
  const rows = parseRows(text).filter(isMain)
  const results = resultsById(rows)
  const out: ChatMessage[] = []
  const byMessage = new Map<string, ChatMessage>()
  for (const row of rows) {
    if (row.type === 'user') {
      const typed = typedText(row)
      if (typed) out.push({ role: 'user', text: typed })
      continue
    }
    if (row.type !== 'assistant' || row.isApiErrorMessage) continue
    const key = String(row.message?.id ?? row.uuid ?? out.length)
    const text = textOf(row).map((t) => t.trim()).filter(Boolean).join('\n\n')
    const ask = toolUses(row).find((u) => u.name === 'AskUserQuestion')
    const question = ask ? toQuestion(ask, results) : undefined
    if (!text && !question) continue
    let message = byMessage.get(key)
    if (!message) {
      message = { role: 'assistant', text: '' }
      byMessage.set(key, message)
      out.push(message)
    }
    if (text) message.text = message.text ? `${message.text}\n\n${text}` : text
    if (question) message.question = question
  }
  return out
}

/** A running session's live state from <config root>/sessions/<pid>.json. */
export function parseLive(text: string): Live | undefined {
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!data || typeof data.sessionId !== 'string' || !data.sessionId) return undefined
  if (data.status !== 'busy' && data.status !== 'waiting' && data.status !== 'idle') return undefined
  const times = [data.updatedAt, data.statusUpdatedAt].filter((n) => typeof n === 'number' && isFinite(n))
  const live: Live = { sessionId: data.sessionId, status: data.status, updatedAt: times.length ? Math.max(...times) : 0 }
  if (typeof data.waitingFor === 'string') live.waitingFor = data.waitingFor
  if (typeof data.name === 'string') live.name = data.name
  if (typeof data.cwd === 'string') live.cwd = data.cwd
  return live
}
