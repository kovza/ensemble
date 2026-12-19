// Drawing: the band above the prompt, the board, and a tile's conversation. Pure: what to draw comes
// in as arguments, and presses call the actions handed in.
import type { ElementTable, RenderSurface } from 'claude-code'
import type { BoardState, ChatMessage, Filters, Question, Status, Tile } from '../types'
import { age, ago, type Board } from './board'
import { redact } from './secrets.mjs'
import { excerpt, linksOf, plainText, present, shortTitle, type LinkChip } from './text'

type E = ElementTable

// Colors. Text uses theme keys, which follow the person's light or dark theme.
// No theme key names a surface, so the soft fills and borders are a warm gray at
// low opacity, which reads on either background. The terminal draws no fills.
let FILL: string | undefined = '#8a7f700f' // tiles
let CHIP: string | undefined = '#8a7f701f' // chip buttons, user bubbles, reply bar
let HOVER: string | undefined = '#8a7f701c' // hover highlight
let EDGE: string | undefined = '#8a7f7033' // a tile's 1px border
const FILLS = { FILL, CHIP, HOVER, EDGE }

/** The terminal draws no Svg, no fills and no hover: it gets glyphs, plain rows and its controls always shown. */
let isGraphic = true

/** Set up for the surface being drawn. */
function useSurface(surface: RenderSurface) {
  isGraphic = surface !== 'terminal'
  FILL = isGraphic ? FILLS.FILL : undefined
  CHIP = isGraphic ? FILLS.CHIP : undefined
  HOVER = isGraphic ? FILLS.HOVER : undefined
  EDGE = isGraphic ? FILLS.EDGE : undefined
}
const GRAY = 'inactive'
const ICON = '#8a8580'
/** The one accent: Needs you. */
const ACCENT = 'warning'

// 16px line icons, drawn on surfaces that have Svg; the terminal gets a glyph.
const svg = (body: string, size = 14) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${ICON}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
const ICONS = {
  terminal: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M4.5 6.5l2 1.5-2 1.5M8.5 10h3"/>'),
  cloud: svg('<path d="M4.5 12.5h7a3 3 0 0 0 .4-6 4 4 0 0 0-7.6 1.1A2.5 2.5 0 0 0 4.5 12.5z"/>'),
  refresh: svg('<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>'),
  pause: svg('<path d="M6 3.5v9M10 3.5v9"/>'),
  play: svg('<path d="M5 3.5l7 4.5-7 4.5z"/>'),
  eraser: svg('<path d="M9.5 2.5l4 4-6 6h-3l-2-2 7-8zM6 6l4 4M7.5 13.5h6"/>'),
  undo: svg('<path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H6M5.5 3.5L3 6l2.5 2.5"/>'),
  pin: svg('<path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5"/>'),
  pinned: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="#d97757" stroke="#d97757" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5"/></svg>`,
  hide: svg('<path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><path d="M3 13L13 3"/>'),
  board: svg('<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>'),
  back: svg('<path d="M10 3.5L5.5 8l4.5 4.5"/>'),
  close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
  more: svg('<circle cx="3.5" cy="8" r="0.6"/><circle cx="8" cy="8" r="0.6"/><circle cx="12.5" cy="8" r="0.6"/>'),
  right: svg('<path d="M6 3.5L10.5 8 6 12.5"/>'),
  down: svg('<path d="M3.5 6L8 10.5 12.5 6"/>'),
  present: svg('<rect x="1.5" y="2.5" width="13" height="9" rx="1.5"/><path d="M8 11.5v2.5M5.5 14h5"/>'),
  // A working session's dot, breathing.
  dot: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" fill="#6a9bd8"><animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite"/></circle></svg>',
} as const
const GLYPH: Record<keyof typeof ICONS, string> = {
  terminal: '›', cloud: '☁', refresh: '↻', pause: '‖', play: '▸', eraser: '⌫', undo: '↶', pin: '○', pinned: '●',
  hide: '×', board: '▦', back: '‹', close: '×', more: '…', right: '▸', down: '▾', present: '▭', dot: '•',
}

function icon(E: E, name: keyof typeof ICONS, alt: string, size = 14) {
  const { Text } = E
  if (isGraphic && 'Svg' in E) {
    const { Svg } = E
    return <Svg source={ICONS[name]} alt={alt} width={size} height={size} />
  }
  return <Text color={name === 'dot' ? 'suggestion' : name === 'pinned' ? ACCENT : GRAY}>{GLYPH[name]}</Text>
}

export type BoardActions = {
  open: (id: string) => void
  pin: (id: string) => void
  hide: (id: string) => void
  refresh: () => void
  /** Pause updates, or resume them. */
  freeze: () => void
  /** Hide all done. */
  clear: () => void
  undo: () => void
  /** Change what the board is narrowed to, which lanes are open, the menu, presentation mode. */
  filter: (change: Partial<Filters>) => void
  /** Close the conversation beside the board. */
  close: () => void
}

type Chip = { key: string; icon?: keyof typeof ICONS; word: string; onPress: () => void; isOff?: boolean; isOn?: boolean; color?: string }

function chip(E: E, c: Chip) {
  const { Box, Text, Button } = E
  const face = (
    <Box
      key={`chip:${c.key}`}
      flexDirection="row"
      alignItems="center"
      gap={1}
      paddingX={1}
      backgroundColor={c.isOn ? HOVER && '#8a7f7038' : CHIP}
      hover={c.isOff || !HOVER ? undefined : { backgroundColor: HOVER }}
    >
      {c.icon ? icon(E, c.icon, '') : null}
      <Text color={c.isOff ? GRAY : c.color} dimColor={c.isOff} weight={c.isOn ? 'semibold' : undefined}>{c.word}</Text>
    </Box>
  )
  // A grayed-out chip is drawn, not pressable.
  return c.isOff ? face : <Button key={c.key} plain label={c.word} onPress={c.onPress}>{face}</Button>
}

const letter = (i: number) => String.fromCharCode(65 + i)

/** A question's options as plain rows: a letter, the label, a check on hover or pick. Inert for now. */
export function drawQuestion(E: E, key: string, q: Question, mask: (s: string) => string = s => s) {
  const { Box, Text } = E
  const picked = (label: string) => q.answers.includes(label)

  if (q.isAnswered) {
    const shown = q.options.filter(o => picked(o.label)).map(o => o.label)
    const typed = q.answers.filter(a => !q.options.some(o => o.label === a))
    return (
      <Box flexDirection="column">
        <Text color={GRAY}>{mask(q.question)}</Text>
        {[...shown, ...typed].map((label, i) => (
          <Box key={`${key}:a${i}`} flexDirection="row" gap={1} paddingX={1}>
            <Text>{mask(label)}</Text>
            <Text color={GRAY}>✓</Text>
          </Box>
        ))}
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text>{mask(q.question)}</Text>
        <Text color={GRAY} size="caption">Coming later</Text>
      </Box>
      {q.options.map((o, i) => (
        <Box
          key={`${key}:o${i}`}
          flexDirection="row"
          gap={1}
          paddingX={1}
          hover={HOVER ? { backgroundColor: HOVER } : undefined}
        >
          <Text color={GRAY}>{letter(i)}</Text>
          <Box flexGrow={1} flexDirection="row" gap={1}>
            <Text>{mask(o.label)}</Text>
            {o.isRecommended ? <Text color={GRAY} size="caption">Recommended</Text> : null}
          </Box>
          {isGraphic ? (
            <Box display="none" hover={{ display: 'flex' }}>
              <Text color={GRAY}>✓</Text>
            </Box>
          ) : null}
        </Box>
      ))}
    </Box>
  )
}

/** How a status reads on a tile: a word and its color. Only Needs you carries the accent. */
function statusWord(t: Tile): { word: string; color: string } {
  const words: Record<Status, { word: string; color: string }> = {
    'needs-you': { word: 'Needs you', color: ACCENT },
    working: { word: 'Working', color: GRAY },
    waiting: { word: 'Waiting on someone else', color: GRAY },
    done: { word: 'Done', color: GRAY },
    failed: { word: 'Failed', color: 'error' },
  }
  return t.status === 'failed' && t.isInterrupted ? { word: 'Stopped', color: GRAY } : words[t.status]
}

/** Rows a tile takes, the same for every tile: its header, a title, two lines of reply, the link chips. */
const TILE_ROWS = 5

/** What a tile says under its title: the question it waits on, or the end of the reply, where an ask usually is. */
function bodyOf(t: Tile): string {
  if (t.question && !t.question.isAnswered) {
    const n = t.question.options.length
    return `${plainText(t.question.question)}${n ? ` · ${n} options` : ''}`
  }
  return excerpt(t.lastReply)
}

function drawTile(E: E, t: Tile, width: number, v: BoardView, act: BoardActions, presentMask: (s: string) => string) {
  const now = v.now
  // Stripping markdown can join a secret the masker saw split (`key = \`value\``): mask it again.
  const mask = (s: string) => presentMask(redact(s))
  const { Box, Text, Button } = E
  const s = statusWord(t)
  const scope = `tile:${t.id}`
  const title = mask(shortTitle(t.title) || 'Untitled session')
  const body = mask(bodyOf(t))
  // Presenting, only a pull request, issue or commit keeps its chip: any other host may name someone.
  const links: LinkChip[] = linksOf(t.lastReply).filter(l => !v.filters.isPresenting || l.kind !== 'link')
  const needs = t.status === 'needs-you'
  // On the terminal there is no hover: the controls are always there.
  const reveal = (always: boolean) =>
    isGraphic && !always ? { display: 'none' as const, hover: { display: 'flex' as const, scope } } : {}
  return (
    <Box
      key={`tile:${t.id}`}
      width={width}
      position="relative"
      backgroundColor={FILL}
      borderStyle={isGraphic ? 'round' : undefined}
      borderColor={isGraphic ? (needs ? ACCENT : EDGE) : undefined}
      hover={HOVER ? { backgroundColor: HOVER, scope } : undefined}
    >
      <Button key={`open:${t.id}`} plain label={title} onPress={() => act.open(t.id)}>
        <Box flexDirection="column" height={TILE_ROWS} overflow="hidden" paddingX={1} width={width - (isGraphic ? 2 : 0)}>
          <Box flexDirection="row" alignItems="center" gap={1} paddingRight={6}>
            {t.status === 'working' ? icon(E, 'dot', 'Working', 8) : t.source === 'cloud' ? icon(E, 'cloud', 'Cloud session') : icon(E, 'terminal', 'Claude Code')}
            <Box flexShrink={1}>
              <Text color={GRAY} wrap="truncate-end">{mask(t.sourceName)}</Text>
            </Box>
            <Text color={GRAY}>·</Text>
            <Text color={s.color} weight={needs ? 'semibold' : undefined}>{s.word}</Text>
            <Text color={GRAY}>· {age(t.changedAt, now)}</Text>
          </Box>
          <Text weight="semibold" wrap="truncate-end">{title}</Text>
          {body ? <Text color={needs ? undefined : GRAY} maxLines={2}>{body}</Text> : null}
          {links.length ? (
            <Box flexDirection="row" gap={1}>
              {links.map((l, i) => (
                <Box key={`link:${t.id}:${i}`} paddingX={1} backgroundColor={CHIP}>
                  <Text color={GRAY} size="caption">{mask(l.label)}</Text>
                </Box>
              ))}
            </Box>
          ) : null}
        </Box>
      </Button>
      <Box position="absolute" top={0} right={1} flexDirection="row" gap={1}>
        <Box {...reveal(t.isPinned)}>
          <Button key={`pin:${t.id}`} plain label={t.isPinned ? 'Unpin' : 'Pin'} onPress={() => act.pin(t.id)}>
            {icon(E, t.isPinned ? 'pinned' : 'pin', t.isPinned ? 'Pinned' : 'Pin', 16)}
          </Button>
        </Box>
        <Box {...reveal(false)}>
          <Button key={`hide:${t.id}`} plain label="Hide" onPress={() => act.hide(t.id)}>
            {icon(E, 'hide', 'Hide', 16)}
          </Button>
        </Box>
      </Box>
    </Box>
  )
}

export type BoardView = {
  board: Board
  state: BoardState
  filters: Filters
  /** Every session's source name, unfiltered: presentation mode's stand-ins. */
  names: string[]
  now: number
  readAt: number
  columns: number
}

const GAP = 2
const MIN_TILE = 34
const MAX_COLUMNS = 3

/** Presentation mode: each folder or repo name gets a stand-in, Project A, B and so on. */
function maskerOf(v: BoardView): (s: string) => string {
  if (!v.filters.isPresenting) return s => s
  // From every session, not only those the filters leave, so a stand-in never changes or misses one.
  const names = [...new Set(v.names)]
    .filter(n => n && n !== 'Cloud' && n !== 'Claude Code')
    .sort()
  const aliases = new Map(names.map((n, i) => [n, `Project ${i < 26 ? letter(i) : i + 1}`]))
  return s => present(s, aliases)
}

function grid(E: E, key: string, tiles: Tile[], v: BoardView, act: BoardActions, mask: (s: string) => string) {
  const { Box } = E
  // One column of rows when narrow; two or three when the pane is wide.
  const cols = Math.min(MAX_COLUMNS, Math.max(1, Math.floor((v.columns + GAP) / (MIN_TILE + GAP))))
  const width = Math.floor((v.columns - GAP * (cols - 1)) / cols)
  return (
    <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={GAP} rowGap={1}>
      {tiles.map(t => drawTile(E, t, width, v, act, mask))}
    </Box>
  )
}

function lane(E: E, key: string, word: string, color: string, tiles: Tile[], v: BoardView, act: BoardActions, mask: (s: string) => string) {
  const { Box, Text } = E
  if (!tiles.length) return null
  return (
    <Box key={key} flexDirection="column" gap={1}>
      <Text color={color} size="caption" weight="semibold">{word} · {tiles.length}</Text>
      {grid(E, `${key}:grid`, tiles, v, act, mask)}
    </Box>
  )
}

function drawBoard(E: E, v: BoardView, act: BoardActions) {
  const { Box, Text, Button, Input } = E
  const { board, filters: f } = v
  const mask = maskerOf(v)
  const frozen = v.state.frozen !== undefined
  const undo = v.state.undo && v.now - v.state.undo.at < 60_000 ? v.state.undo : undefined
  const { needYou, working, done } = board.counts
  const allDone = [...board.done, ...board.older]

  // The status line: each count narrows the board to its lane, and lets go when pressed again.
  const count = (key: Filters['status'], n: number, word: string, color?: string): Chip => ({
    key: `count:${key}`, word: `${n} ${word}`, color, isOn: f.status === key,
    onPress: () => act.filter({ status: f.status === key ? '' : key }),
  })
  const counts = [
    count('needs-you', needYou, needYou === 1 ? 'needs you' : 'need you', needYou ? ACCENT : undefined),
    count('working', working, 'working'),
    count('done', done, 'done'),
  ]
  const where = !v.readAt ? 'Reading your sessions'
    : frozen ? `Paused${board.newCount ? ` · ${board.newCount} new` : ''}` : `Updated ${ago(v.readAt, v.now)}`

  const source = (key: Filters['source'], word: string): Chip => ({
    key: `source:${key || 'all'}`, word, isOn: f.source === key, onPress: () => act.filter({ source: key }),
  })
  const menu: Chip[] = [
    frozen
      ? { key: 'freeze', icon: 'play', word: 'Resume updates', onPress: act.freeze }
      : { key: 'freeze', icon: 'pause', word: 'Pause updates', onPress: act.freeze },
    { key: 'clear', icon: 'eraser', word: 'Hide all done', onPress: act.clear, isOff: allDone.every(t => t.isPinned) },
    { key: 'undo', icon: 'undo', word: 'Undo', onPress: act.undo, isOff: !undo },
    { key: 'present', icon: 'present', word: f.isPresenting ? 'Stop presenting' : 'Presentation mode', onPress: () => act.filter({ isPresenting: !f.isPresenting }) },
  ]
  const isEmpty = v.readAt > 0 && board.tiles.length === 0 && !board.done.length && !board.older.length

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Text size="title" weight="semibold">Ensemble</Text>
        <Box flexDirection="row" gap={1}>
          {chip(E, { key: 'refresh', icon: 'refresh', word: 'Refresh', onPress: act.refresh })}
          {chip(E, { key: 'menu', icon: 'more', word: 'More', isOn: f.isMenuOpen, onPress: () => act.filter({ isMenuOpen: !f.isMenuOpen }) })}
        </Box>
      </Box>
      {f.isMenuOpen ? <Box flexDirection="row" flexWrap="wrap" gap={1} justifyContent="flex-end">{menu.map(c => chip(E, c))}</Box> : null}
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
        {counts.map(c => chip(E, c))}
        <Text color={GRAY} size="caption">{where}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
        <Box flexGrow={1} minWidth={20}>
          <Input key="search" placeholder="Search" value={f.query} onInput={q => act.filter({ query: q })} onSubmit={q => act.filter({ query: q })} />
        </Box>
        {chip(E, source('', 'All'))}
        {chip(E, source('local', 'Local'))}
        {chip(E, source('cloud', 'Cloud'))}
      </Box>
      {lane(E, 'lane:needs', 'Needs you', ACCENT, board.needYou, v, act, mask)}
      {lane(E, 'lane:working', 'Working', GRAY, board.working, v, act, mask)}
      {board.counts.done && (f.status === '' || f.status === 'done') ? (
        <Box flexDirection="column" gap={1}>
          <Button key="lane:done" plain label={`Done · ${board.counts.done}`} onPress={() => act.filter({ showDone: !f.showDone })}>
            <Box flexDirection="row" alignItems="center" gap={1}>
              {icon(E, f.showDone || f.status === 'done' ? 'down' : 'right', '')}
              <Text color={GRAY} size="caption" weight="semibold">Done · {board.counts.done}</Text>
            </Box>
          </Button>
          {f.showDone || f.status === 'done' ? grid(E, 'lane:done:grid', [...board.done, ...(f.showOlder ? board.older : [])], v, act, mask) : null}
          {(f.showDone || f.status === 'done') && board.older.length
            ? chip(E, { key: 'older', word: f.showOlder ? 'Hide older' : `Show ${board.older.length} older`, onPress: () => act.filter({ showOlder: !f.showOlder }) })
            : null}
        </Box>
      ) : null}
      {isEmpty ? <Text color={GRAY}>{f.query || f.source || f.status ? 'Nothing matches' : 'Nothing on your board'}</Text> : null}
      {board.hiddenTrivial > 0 || f.showTrivial ? (
        <Box flexDirection="row">
          {chip(E, {
            key: 'trivial',
            word: f.showTrivial ? 'Hide short sessions' : `Show ${board.hiddenTrivial} hidden`,
            onPress: () => act.filter({ showTrivial: !f.showTrivial }),
          })}
        </Box>
      ) : null}
      <Text color={GRAY} size="caption">Ensemble · a concept by kovza</Text>
    </Box>
  )
}

/** Most messages the side panel draws; older ones are left out. */
const MAX_MESSAGES = 400

/** A conversation to draw; `state` says it is still loading or could not be read. */
export type Chat = { title: string; messages: ChatMessage[]; isCut: boolean; state?: 'loading' | 'failed' }

function drawConversation(E: E, chat: Chat, columns: number, isBeside: boolean, act: BoardActions, mask: (s: string) => string) {
  const { Box, Text, Markdown } = E
  const { messages, isCut } = chat
  const shown = messages.slice(-MAX_MESSAGES)
  const isShort = isCut || messages.length > shown.length
  const leave: Chip = isBeside
    ? { key: 'close', icon: 'close', word: 'Close', onPress: act.close }
    : { key: 'close', icon: 'back', word: 'Board', onPress: act.close }
  return (
    <Box flexDirection="column" gap={1} width={columns}>
      <Box flexDirection="row" alignItems="center" gap={1}>
        {isBeside ? null : chip(E, leave)}
        <Box flexGrow={1}>
          <Text weight="semibold">{mask(shortTitle(chat.title) || chat.title)}</Text>
        </Box>
        {isBeside ? chip(E, leave) : null}
      </Box>
      {isShort ? <Text color={GRAY} size="caption">Earlier messages not shown</Text> : null}
      {chat.state === 'loading' ? <Text color={GRAY}>Loading the conversation</Text> : null}
      {chat.state === 'failed' ? <Text color={GRAY}>Couldn't load this conversation</Text> : null}
      {shown.length === 0 && !chat.state ? <Text color={GRAY}>Nothing in this conversation yet.</Text> : null}
      {shown.map((m, i) =>
        m.role === 'user' ? (
          <Box key={`m${i}`} flexDirection="row" justifyContent="flex-end" paddingLeft={Math.floor(columns / 5)}>
            <Box backgroundColor={CHIP} paddingX={1}>
              <Text>{mask(m.text)}</Text>
            </Box>
          </Box>
        ) : (
          <Box key={`m${i}`} flexDirection="column" gap={1}>
            {m.text ? <Markdown text={mask(m.text)} /> : null}
            {m.question ? drawQuestion(E, `cq:${i}`, m.question, mask) : null}
          </Box>
        ),
      )}
      <Box flexDirection="row" justifyContent="space-between" paddingX={1} backgroundColor={CHIP}>
        <Text color={GRAY}>Reply</Text>
        <Text color={GRAY} size="caption">Coming later</Text>
      </Box>
    </Box>
  )
}

/** Below this many columns the conversation takes the board's place instead of sitting beside it. */
const SPLIT_AT = 110

/**
 * The board pane: the board alone, or with a tile's conversation beside it
 * when there is room, or in its place, with a way back, when there is not.
 */
export function drawScreen(E: E, surface: RenderSurface, v: BoardView, act: BoardActions, chat?: Chat) {
  useSurface(surface)
  const { Box } = E
  if (!chat) return drawBoard(E, v, act)
  const mask = maskerOf(v)
  if (v.columns < SPLIT_AT) return drawConversation(E, chat, v.columns, false, act, mask)
  const side = Math.min(80, Math.max(44, Math.floor(v.columns * 0.4)))
  const left = v.columns - side - GAP
  return (
    <Box flexDirection="row" columnGap={GAP} alignItems="flex-start">
      <Box width={left}>{drawBoard(E, { ...v, columns: left }, act)}</Box>
      {drawConversation(E, chat, side, true, act, mask)}
    </Box>
  )
}

export type BandView = { needYou: number; working: number; readAt: number }

/** The row above the prompt: what needs the person and what runs, and the way in. */
export function drawBand(E: E, surface: RenderSurface, v: BandView, openBoard: () => void) {
  useSurface(surface)
  const { Box, Text } = E
  const quiet = v.needYou === 0 && v.working === 0
  return (
    <Box flexDirection="row" alignItems="center" gap={1}>
      <Text weight="semibold">Ensemble</Text>
      <Box flexShrink={1} flexDirection="row" gap={1}>
        {!v.readAt ? <Text color={GRAY} wrap="truncate-end">· Reading your sessions</Text> : null}
        {v.readAt && v.needYou > 0 ? <Text color={ACCENT} wrap="truncate-end">· {v.needYou} {v.needYou === 1 ? 'needs' : 'need'} you</Text> : null}
        {v.readAt && v.working > 0 ? <Text color={GRAY} wrap="truncate-end">· {v.working} working</Text> : null}
        {v.readAt && quiet ? <Text color={GRAY} wrap="truncate-end">· All quiet</Text> : null}
      </Box>
      {chip(E, { key: 'open-board', icon: 'board', word: 'Open board', onPress: openBoard })}
    </Box>
  )
}
