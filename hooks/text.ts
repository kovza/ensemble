// Turns an assistant's markdown reply into what a small tile shows: plain
// text, its last sentences, link chips, a title, and the presentation-mode mask.
// Pure: no `$`, no I/O.
//
// Every regex here runs in linear time. A pattern that starts with a run
// (`[...]+`) is guarded by a lookbehind so it starts only where the run
// starts, never once per character inside it; runs next to each other never
// share characters; and anything that would loop (markers at a line start,
// trailing punctuation) is a plain loop or a sticky regex, not backtracking.

/** Marks where a bare URL was removed, so the punctuation around it can be tidied. */
const GONE = '\uE000'

const ENTITIES: Record<string, string> = {
  '&gt;': '>', '&lt;': '<', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&nbsp;': ' ',
}
/** One pass, so `&amp;gt;` becomes `&gt;`, not `>`. */
const decode = (s: string) => s.replace(/&(?:gt|lt|amp|quot|#39|#x27|apos|nbsp);/g, (e) => ENTITIES[e] ?? e)

/** A bare http(s) URL; it stops at spaces, brackets, quotes, backticks and pipes. */
const URL_RE = /\bhttps?:\/\/[^\s<>()[\]{}"'`|\\]+/gi
/** A markdown link or image: `[text](url)`, `![alt](url)`. */
const LINK_RE = /!?\[([^[\]\n]*)\]\(([^()\s]*)\)/g
/** Links and URLs in the order they appear; group 2 is a markdown link's target. */
const ANY_LINK_RE = new RegExp(`${LINK_RE.source}|${URL_RE.source}`, 'gi')

/** Punctuation that ends a sentence rather than a URL or path. */
const TRAIL = new Set([...'.,;:!?*_~\'"\u2019\u201D'])
/** Closers that may follow a sentence's `.`, `!` or `?`. */
const CLOSERS = new Set([...')]"\'\u2019\u201D*_'])
/** Not left before a '…'. */
const DANGLING = new Set([...' .,;:!?-\u2013\u2014([{\'"/\u2018\u201C'])

/** A letter or digit; ASCII is checked without a regex, as this runs once per `*` or `_` run. */
function isWord(c: string | undefined): boolean {
  if (c === undefined) return false
  const n = c.charCodeAt(0)
  if (n < 128) return (n >= 48 && n <= 57) || (n >= 65 && n <= 90) || (n >= 97 && n <= 122)
  return /[\p{L}\p{N}]/u.test(c)
}
function isSpace(c: string | undefined): boolean {
  if (c === undefined) return false
  return c === ' ' || c === '\t' || c === '\n' || (c.charCodeAt(0) > 127 && /\s/.test(c))
}

/** `s` without its trailing run of `chars`, and that run. */
function splitEnd(s: string, chars: Set<string>): [string, string] {
  let i = s.length
  while (i > 0 && chars.has(s[i - 1] ?? '')) i--
  return [s.slice(0, i), s.slice(i)]
}

/** The lines outside fenced code blocks (``` or ~~~); an unclosed fence runs to the end. */
function codeFree(md: string): string[] {
  if (!md.includes('```') && !md.includes('~~~')) return md.split('\n')
  const out: string[] = []
  let fence = ''
  for (const line of md.split('\n')) {
    const t = line.trim()
    const opener = t.startsWith('```') ? '```' : t.startsWith('~~~') ? '~~~' : ''
    if (fence) {
      if (opener === fence) fence = ''
    } else if (opener) fence = opener
    else out.push(line)
  }
  return out
}

const RULE_START = new Set([...'-*_=|:'])
const HASH = new Set(['#'])

/** A thematic break (`---`, `***`, `___`, `===`) or a table's separator row. */
function isRule(line: string): boolean {
  const start = line.trimStart()
  if (start.length < 3 || !RULE_START.has(start[0] ?? '')) return false
  const t = line.replace(/\s+/g, '')
  if (t.length >= 3 && /^(?:-+|\*+|_+|=+)$/.test(t)) return true
  return t.includes('-') && t.includes('|') && /^[|:-]+$/.test(t)
}

/** Quote, heading, list and task markers at a line's start; sticky, so each is tried once. */
const MARKER_RE = /(?:>|#{1,6}(?=\s|$)|[-*+](?=\s|$)|\d{1,9}[.)](?=\s|$)|\[[ xX]\](?=\s|$))\s*/y

function stripMarkers(line: string): string {
  const s = line.trim()
  let at = 0
  let heading = false
  for (;;) {
    MARKER_RE.lastIndex = at
    const m = MARKER_RE.exec(s)
    if (!m || m[0].length === 0) break
    if (m[0][0] === '#') heading = true
    at += m[0].length
  }
  let rest = s.slice(at)
  if (heading) {
    // `## Title ##`: drop the closing hashes.
    const [body, hashes] = splitEnd(rest, HASH)
    if (hashes && (body === '' || body.endsWith(' '))) rest = body
  }
  return rest
}

/** Emphasis, strike-through and table pipes, outside code spans. */
function prose(s: string): string {
  return s
    .replace(/\*+/g, (m, at: number, all: string) => {
      const before = all[at - 1]
      const after = all[at + m.length]
      // `a*b` and `2 * 3` are not emphasis.
      return (isWord(before) && isWord(after)) || (isSpace(before) && isSpace(after)) ? m : ''
    })
    // snake_case keeps its underscores.
    .replace(/_+/g, (m, at: number, all: string) => (isWord(all[at - 1]) && isWord(all[at + m.length]) ? m : ''))
    .replace(/~{2,}/g, '')
    .replace(/\|/g, ' ')
}

function lineText(line: string): string {
  if (line.trim() === '' || isRule(line)) return ''
  const bare = stripMarkers(line)
  if (bare === '') return ''
  const s = bare
    // A quoted heading left inside a line (`… &gt; ## Next`) is markup too.
    .replace(/(?<!\S)>\s?#{1,6}(?=\s|$)/g, '')
    .replace(LINK_RE, (_m, text: string) => text)
    .replace(URL_RE, (url) => GONE + splitEnd(url, TRAIL)[1])
    .replace(/<br\s*\/?>/gi, ' ')
  // Odd pieces are code spans, kept as they are; a last unclosed one is prose.
  const parts = s.split(/`+/)
  return parts.map((p, i) => (i % 2 === 1 && i < parts.length - 1 ? p : prose(p))).join('')
}

/** One line, single spaces, and no stray punctuation where a URL was. */
function tidy(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/[([<{] ?\uE000 ?[)\]>}]/g, GONE)
    .replace(/[:;,]? ?\uE000 ?(?=[.,;:!?)\]]|$)/g, '')
    .replace(/ ?\uE000/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** A raw line without stray URL marks, its entities decoded. */
function prep(line: string): string {
  const s = line.includes(GONE) ? line.split(GONE).join('') : line
  return s.includes('&') ? decode(s) : s
}

/** Markdown to one line of plain text. */
export function plainText(md: string): string {
  return tidy(codeFree(md.replace(/\r/g, '')).map((line) => lineText(prep(line))).join(' '))
}

/** Sentences: each ends at `.`, `!` or `?` (and any closers) before a space or the end. */
function sentences(s: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '.' && s[i] !== '!' && s[i] !== '?') continue
    let j = i + 1
    while (j < s.length && CLOSERS.has(s[j] ?? '')) j++
    if (j === s.length || s[j] === ' ') {
      const t = s.slice(start, j).trim()
      if (t) out.push(t)
      start = j
      i = j - 1
    }
  }
  const rest = s.slice(start).trim()
  if (rest) out.push(rest)
  return out
}

const isHigh = (c: string | undefined) => c !== undefined && c >= '\uD800' && c <= '\uDBFF'
const isLow = (c: string | undefined) => c !== undefined && c >= '\uDC00' && c <= '\uDFFF'

/** The end of `s` in at most `max` characters, from a word start, after a '…'. */
function cutStart(s: string, max: number): string {
  if (max <= 1) return max === 1 ? '…' : ''
  const keep = max - 1
  let t = s.slice(s.length - keep)
  if (s[s.length - keep - 1] !== ' ') {
    const space = t.indexOf(' ')
    if (space >= 0 && space < t.length - 1) t = t.slice(space + 1)
  }
  if (isLow(t[0])) t = t.slice(1)
  return '…' + t.trimStart()
}

/** The start of `s` in at most `max` characters, to a word end, then a '…'. */
function cutEnd(s: string, max: number): string {
  if (s.length <= max) return s
  if (max <= 1) return max === 1 ? '…' : ''
  const hard = s.slice(0, max - 1)
  let cut = hard
  if (s[max - 1] !== ' ') {
    const space = cut.lastIndexOf(' ')
    if (space > 0) cut = cut.slice(0, space)
  }
  cut = splitEnd(cut, DANGLING)[0]
  if (!cut) cut = hard.trimEnd()
  if (isHigh(cut[cut.length - 1])) cut = cut.slice(0, -1)
  return cut + '…'
}

/** The end of a reply a tile shows: its last whole sentences, up to `max` characters. */
export function excerpt(md: string, max = 220): string {
  const text = plainText(md)
  if (!text || max <= 0) return ''
  if (text.length <= max) return text
  const parts = sentences(text)
  let out = ''
  for (let k = parts.length - 1; k >= 0; k--) {
    const part = parts[k] ?? ''
    const next = out ? `${part} ${out}` : part
    if (next.length > max) break
    out = next
  }
  return out || cutStart(parts[parts.length - 1] ?? text, max)
}

export type LinkChip = { label: string; kind: 'pr' | 'issue' | 'commit' | 'link' }

/** A URL as a chip; null when it has no usable host. Never an owner, repo, path or query. */
function chipOf(url: string): LinkChip | null {
  const scheme = url.indexOf('://')
  if (scheme < 0 || !/^https?$/i.test(url.slice(0, scheme))) return null
  const rest = url.slice(scheme + 3)
  let end = rest.length
  for (const c of '/?#') {
    const at = rest.indexOf(c)
    if (at >= 0 && at < end) end = at
  }
  const authority = rest.slice(0, end)
  let host = authority.slice(authority.lastIndexOf('@') + 1)
  const port = host.indexOf(':')
  if (port >= 0) host = host.slice(0, port)
  host = host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  if (!/^[a-z0-9.-]+$/.test(host) || !/[a-z0-9]/.test(host)) return null
  if (host === 'github.com') {
    const path = rest.slice(end).split(/[?#]/)[0] ?? ''
    const [, , kind, id = ''] = path.split('/').filter(Boolean)
    if (kind === 'pull' && /^\d{1,10}$/.test(id)) return { label: `PR #${id}`, kind: 'pr' }
    if (kind === 'issues' && /^\d{1,10}$/.test(id)) return { label: `Issue #${id}`, kind: 'issue' }
    if (kind === 'commit' && /^[0-9a-f]{7,64}$/i.test(id)) return { label: `Commit ${id.slice(0, 7).toLowerCase()}`, kind: 'commit' }
  }
  return { label: host, kind: 'link' }
}

/** The links in a text, as chips. */
export function linksOf(md: string, max = 3): LinkChip[] {
  const out: LinkChip[] = []
  if (max <= 0) return out
  const seen = new Set<string>()
  const re = new RegExp(ANY_LINK_RE.source, 'gi')
  const text = codeFree(md.replace(/\r/g, '')).join('\n')
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const url = m[2] !== undefined ? m[2] : splitEnd(m[0], TRAIL)[0]
    const chip = chipOf(url)
    if (!chip || seen.has(chip.label)) continue
    seen.add(chip.label)
    out.push(chip)
    if (out.length >= max) break
  }
  return out
}

/** A tile title. */
export function shortTitle(text: string, max = 72): string {
  let line = ''
  for (const raw of codeFree(text.replace(/\r/g, ''))) {
    const words = lineText(prep(raw))
    if (words === '') continue
    line = tidy(words)
    if (line) break
  }
  if (!line) return ''
  const first = sentences(line)[0]
  if (first && first.length >= 12) line = first
  return cutEnd(line, max)
}

const PATH_CHARS = String.raw`[^\s"'` + '`' + String.raw`<>()[\]{}|,;]`
/**
 * A path: under a home folder (`/Users/…`, `/home/…`, a user name with spaces
 * in it too, when a `/` follows it), a system folder (`/private/…`, `/tmp/…`,
 * `/var/…` and the like), `~/…`, `C:\…` or `C:/…`.
 */
const PATH_SRC = String.raw`(?<![\w.~-])(?:\/(?:Users|home)\/[^\/\s"'<>()[\]{}|,;` + '`' + String.raw`]+(?: [^\/\s"'<>()[\]{}|,;` + '`' + String.raw`]+)*(?=\/)|\/(?:Users|home|root|private|tmp|var|Volumes|mnt|opt|srv|media|workspace|workspaces)\/|~\/|[A-Za-z]:[\\\/])` + PATH_CHARS + '*'
/** An email address; it starts only where its run of name characters starts. */
const EMAIL_SRC = String.raw`(?<![\w.%+-])[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+`
/** An @handle, not inside an email or a path. */
const HANDLE_SRC = String.raw`(?<![\w.@\/+-])@[A-Za-z0-9][\w-]*`

const escapeRe = (s: string) => s.replace(/[\\^$.*+?()[\]{}|\/]/g, '\\$&')

/** The aliases as one whole-word, case-insensitive alternation, longest first. */
function aliasSource(aliases: ReadonlyMap<string, string>): [string, Map<string, string>] {
  const byLower = new Map<string, string>()
  const keys = [...aliases.keys()].filter((k) => k.trim() !== '').sort((a, b) => b.length - a.length)
  for (const k of keys) if (!byLower.has(k.toLowerCase())) byLower.set(k.toLowerCase(), aliases.get(k) ?? '')
  if (keys.length === 0) return ['(?!)', byLower]
  return [`(?<![\\p{L}\\p{N}_-])(?:${keys.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_-])`, byLower]
}

/**
 * Presentation mode: text with private names masked. One pass from left to
 * right, so nothing is masked twice and a replacement is never masked again.
 * Where two masks start at the same place, a URL, path or email wins over an
 * alias, so an alias inside one never breaks it apart (the whole is masked).
 */
export function present(text: string, aliases: ReadonlyMap<string, string>): string {
  const [alias, byLower] = aliasSource(aliases)
  const re = new RegExp(`(${URL_RE.source})|(${PATH_SRC})|(${EMAIL_SRC})|(${alias})|(${HANDLE_SRC})`, 'giu')
  return text.replace(re, (...args: unknown[]) => {
    const [, url, path, email, name] = args as (string | undefined)[]
    // After the groups come the match's offset and the whole text.
    const at = args[args.length - 2] as number
    const whole = args[args.length - 1] as string
    if (url !== undefined) {
      const [body, tail] = splitEnd(url, TRAIL)
      // A markdown link's target: no label to show, and it must stay a target.
      if (whole.slice(Math.max(0, at - 2), at) === '](') return '#' + tail
      // Only a pull request, issue or commit keeps a label; any other host may name a person or company.
      const chip = chipOf(body)
      return (chip && chip.kind !== 'link' ? chip.label : 'a link') + tail
    }
    if (path !== undefined) return 'a path' + splitEnd(path, TRAIL)[1]
    if (email !== undefined) return 'an email'
    if (name !== undefined) return byLower.get(name.toLowerCase()) ?? name
    return '@someone'
  })
}
