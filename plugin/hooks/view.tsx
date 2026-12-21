// Drawing: the band above the prompt, the board, and a tile's conversation. Pure: what to draw comes
// in as arguments, and presses call the actions handed in.
import type { ElementTable, RenderSurface } from 'claude-code'
import type { BoardState, ChatMessage, Question, Status, Tile } from '../types'
import { ago, type Board } from './board'

type E = ElementTable

// Colors. Text uses theme keys, which follow the person's light or dark theme.
// No theme key names a surface, so the soft fills are a warm gray at low
// opacity, which reads on either background. The terminal draws no fills.
let FILL: string | undefined = '#8a7f7014' // tiles
let CHIP: string | undefined = '#8a7f701f' // chip buttons, user bubbles, reply bar
let HOVER: string | undefined = '#8a7f7029' // hover highlight
let PANEL: string | undefined = '#ffffff1f' // the latest reply: a shade lighter than its tile
const FILLS = { FILL, CHIP, HOVER, PANEL }

/** The terminal draws no Svg and no fills: it gets glyphs and plain rows. */
let hasSvg = true
/** The surface being drawn. */
let SURFACE: RenderSurface = 'desktop'

/** Set up for the surface being drawn. */
function useSurface(surface: RenderSurface) {
  const hasFills = surface !== 'terminal'
  SURFACE = surface
  hasSvg = hasFills
  FILL = hasFills ? FILLS.FILL : undefined
  CHIP = hasFills ? FILLS.CHIP : undefined
  HOVER = hasFills ? FILLS.HOVER : undefined
  PANEL = hasFills ? FILLS.PANEL : undefined
}
const GRAY = 'inactive'
const ICON = '#8a8580'
/** The terminal's set pin (●) in the main text color. Elsewhere the pinned Svg is filled with ICON. */
const PIN_ON = 'text'

const STATUS: Record<Status, { label: string; color: string }> = {
  'needs-you': { label: 'Needs you', color: 'warning' },
  working: { label: 'Working', color: 'suggestion' },
  waiting: { label: 'Waiting on someone else', color: GRAY },
  done: { label: 'Done', color: 'success' },
  failed: { label: 'Failed', color: 'error' },
}

// 16px line icons, drawn on surfaces that have Svg; the terminal gets a glyph.
// SVG's namespace name, which an SVG drawn on its own needs. It is a fixed name, never a link to open.
const SVG_NAMESPACE = ['http:', '', ['www', 'w3', 'org'].join('.'), '2000', 'svg'].join('/')
const svg = (body: string, size = 14) =>
  `<svg xmlns="${SVG_NAMESPACE}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${ICON}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
const ICONS = {
  terminal: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M4.5 6.5l2 1.5-2 1.5M8.5 10h3"/>'),
  cloud: svg('<path d="M4.5 12.5h7a3 3 0 0 0 .4-6 4 4 0 0 0-7.6 1.1A2.5 2.5 0 0 0 4.5 12.5z"/>'),
  refresh: svg('<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>'),
  pause: svg('<path d="M6 3.5v9M10 3.5v9"/>'),
  play: svg('<path d="M5 3.5l7 4.5-7 4.5z"/>'),
  eraser: svg('<path d="M9.5 2.5l4 4-6 6h-3l-2-2 7-8zM6 6l4 4M7.5 13.5h6"/>'),
  undo: svg('<path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H6M5.5 3.5L3 6l2.5 2.5"/>'),
  pin: svg('<path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5"/>'),
  pinned: svg('<path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5" fill="' + ICON + '"/>'),
  plus: svg('<path d="M8 3v10M3 8h10"/>'),
  more: svg('<path d="M4 6l4 4 4-4"/>'),
  less: svg('<path d="M4 10l4-4 4 4"/>'),
  board: svg('<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>'),
  back: svg('<path d="M10 3.5L5.5 8l4.5 4.5"/>'),
  close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
} as const
const GLYPH: Record<keyof typeof ICONS, string> = {
  terminal: '›', cloud: '☁', refresh: '↻', pause: '‖', play: '▸', eraser: '⌫', undo: '↶', pin: '○', pinned: '●', plus: '+', more: '▾', less: '▴',
  board: '▦', back: '‹', close: '×',
}

function icon(E: E, name: keyof typeof ICONS, alt: string) {
  const { Text } = E
  if (hasSvg && 'Svg' in E) {
    const { Svg } = E
    return <Svg source={ICONS[name]} alt={alt} width={14} height={14} />
  }
  return <Text color={name === 'pinned' ? PIN_ON : GRAY}>{GLYPH[name]}</Text>
}

export type BoardActions = {
  open: (id: string) => void
  pin: (id: string) => void
  expand: (id: string) => void
  refresh: () => void
  freeze: () => void
  clear: () => void
  undo: () => void
  /** Show every item, or the board's usual size again. */
  showAll: () => void
  /** Show or hide the list of what is off the board. */
  showHidden: () => void
  /** "Put back": bring one of those back onto the board. */
  restore: (id: string) => void
  /** A tile's ×: take just that one off the board. */
  remove: (id: string) => void
  /** Close the conversation beside the board. */
  close: () => void
}

type Chip = { key: string; icon: keyof typeof ICONS; word: string; onPress: () => void; isOff?: boolean }

function chip(E: E, c: Chip) {
  const { Box, Text, Button } = E
  const face = (
    <Box
      key={`chip:${c.key}`}
      flexDirection="row"
      alignItems="center"
      gap={1}
      paddingX={1}
      backgroundColor={CHIP}
      hover={c.isOff || !HOVER ? undefined : { backgroundColor: HOVER }}
    >
      {icon(E, c.icon, '')}
      <Text color={c.isOff ? GRAY : undefined} dimColor={c.isOff}>{c.word}</Text>
    </Box>
  )
  // A grayed-out chip is drawn, not pressable.
  return c.isOff ? face : <Button key={c.key} plain label={c.word} onPress={c.onPress}>{face}</Button>
}

const letter = (i: number) => String.fromCharCode(65 + i)

/** A question's options as plain rows: a letter, the label, a check on hover or pick. Inert for now. */
export function drawQuestion(E: E, key: string, q: Question) {
  const { Box, Text } = E
  const picked = (label: string) => q.answers.includes(label)

  if (q.isAnswered) {
    const shown = q.options.filter(o => picked(o.label)).map(o => o.label)
    const typed = q.answers.filter(a => !q.options.some(o => o.label === a))
    return (
      <Box flexDirection="column">
        <Text color={GRAY}>{q.question}</Text>
        {[...shown, ...typed].map((label, i) => (
          <Box key={`${key}:a${i}`} flexDirection="row" gap={1} paddingX={1}>
            <Text>{label}</Text>
            <Text color={GRAY}>✓</Text>
          </Box>
        ))}
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text>{q.question}</Text>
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
            <Text>{o.label}</Text>
            {o.isRecommended ? <Text color={GRAY} size="caption">Recommended</Text> : null}
          </Box>
          <Box display="none" hover={{ display: 'flex' }}>
            <Text color={GRAY}>✓</Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

/** Rough count of the rows a text takes at a width, to decide on "Show all". */
function rowsOf(text: string, width: number): number {
  const w = Math.max(10, width)
  return text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / w)), 0)
}

/** The reply box shows this many lines, so tiles keep a steady height; "Show all" opens the rest. */
const REPLY_LINES = 3
/** Offer "Show all" a little early: proportional text can wrap more than the estimate. */
const SHOW_ALL_AT = 2

/**
 * A small control drawn as its icon. The editor panel and the phones draw a Button's label rather
 * than an Svg inside it, so there the label is the glyph itself, as in the terminal.
 */
function tool(E: E, key: string, name: keyof typeof ICONS, label: string, alt: string, onPress: () => void) {
  const { Button, Text } = E
  if (SURFACE === 'vscode' || SURFACE === 'mobile') {
    return (
      <Button key={key} plain label={GLYPH[name]} onPress={onPress}>
        <Text color={name === 'pinned' ? PIN_ON : GRAY}>{GLYPH[name]}</Text>
      </Button>
    )
  }
  return <Button key={key} plain label={label} onPress={onPress}>{icon(E, name, alt)}</Button>
}

/**
 * The title, two lines at most, left-aligned. The desktop app draws a plain Button at its text's own
 * width, so there it is a card as wide as the tile's inside. The editor panel draws any Button as a
 * boxed, centered control, so there the title is plain text with a small › beside it that opens it.
 */
function drawTitle(E: E, t: Tile, width: number, act: BoardActions) {
  const { Box, Button, Text } = E
  const text = <Text weight="semibold" maxLines={TITLE_LINES}>{t.title}</Text>
  if (SURFACE === 'vscode') {
    return (
      <Box flexDirection="row" alignItems="flex-start" gap={1}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>{text}</Box>
        <Button key={`open:${t.id}`} plain label="›" onPress={() => act.open(t.id)}>
          <Text color={GRAY}>›</Text>
        </Button>
      </Box>
    )
  }
  return (
    <Button key={`open:${t.id}`} plain label={t.title} onPress={() => act.open(t.id)}>
      {SURFACE === 'desktop' ? <Box width={Math.max(1, width - 2)}>{text}</Box> : text}
    </Button>
  )
}
const TITLE_LINES = 2

function drawTile(E: E, t: Tile, width: number, isExpanded: boolean, now: number, seenAt: number, act: BoardActions) {
  const { Box, Text, Button } = E
  const fluid = isFluid()
  const s = STATUS[t.status]
  // Changed since the board was last opened.
  const isNew = seenAt > 0 && t.changedAt > seenAt
  // The reply box's padding and edge take four more columns where it shows.
  const isLong = rowsOf(t.lastReply, width - (PANEL ? 10 : 6)) > SHOW_ALL_AT || t.lastReply.length > 240
  return (
    <Box
      key={`tile:${t.id}`}
      flexDirection="column"
      width={fluid ? MIN_TILE : width}
      flexGrow={fluid ? 1 : undefined}
      flexShrink={fluid ? 1 : undefined}
      minWidth={fluid ? 0 : undefined}
      marginBottom={fluid ? 1 : undefined}
      gap={1}
      padding={1}
      backgroundColor={FILL}
    >
      <Box flexDirection="row" alignItems="center" gap={1}>
        {isNew ? <Text color="suggestion" size="caption">●</Text> : null}
        {t.source === 'cloud' ? icon(E, 'cloud', 'Cloud session') : icon(E, 'terminal', 'Claude Code')}
        {/* The folder name gives way to the status and the pin, which keep their place on the right. */}
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text color={GRAY} wrap="truncate-end">{t.sourceName}</Text>
        </Box>
        {/* On a narrow tile a long status is cut before the pin or the × move. */}
        <Box flexShrink={1} minWidth={0}>
          <Text color={s.color} wrap="truncate-end">{s.label}</Text>
        </Box>
        {/* Always there: an outline pin, or a filled one once pinned; then the × that takes this tile off. */}
        <Box flexShrink={0} flexDirection="row" alignItems="center" gap={1}>
          {tool(E, `pin:${t.id}`, t.isPinned ? 'pinned' : 'pin', t.isPinned ? 'Unpin' : 'Pin', t.isPinned ? 'Pinned' : 'Pin', () => act.pin(t.id))}
          {tool(E, `remove:${t.id}`, 'close', 'Remove from board', 'Remove from board', () => act.remove(t.id))}
        </Box>
      </Box>
      {drawTitle(E, t, width, act)}
      {t.question ? drawQuestion(E, `q:${t.id}`, t.question) : null}
      {t.lastReply ? (
        <Box
          flexDirection="column"
          paddingX={PANEL ? 1 : 0}
          paddingY={PANEL ? 'xs' : 0}
          backgroundColor={PANEL}
          borderStyle={PANEL ? 'round' : undefined}
          borderColor={PANEL}
        >
          <Text maxLines={isExpanded ? undefined : REPLY_LINES}>{t.lastReply}</Text>
          {isLong ? (
            <Button key={`more:${t.id}`} plain label={isExpanded ? 'Show less' : 'Show all'} onPress={() => act.expand(t.id)}>
              <Text color={GRAY}>{isExpanded ? 'Show less' : 'Show all'}</Text>
            </Button>
          ) : null}
        </Box>
      ) : null}
      <Text color={GRAY} size="caption">{ago(t.changedAt, now)}</Text>
    </Box>
  )
}

export type BoardView = {
  board: Board
  state: BoardState
  expanded: string[]
  /** The person asked for every item, and for the list of what is off the board. */
  showAll: boolean
  showHidden: boolean
  /** When the board was opened before this time (0: never); newer changes carry a dot. */
  seenAt: number
  now: number
  readAt: number
  columns: number
}

const GAP = 2
const MIN_TILE = 34
/** Empty slots after the last tile on the editor panel, so a short last row keeps the others' width. */
const SLOTS = 16

/**
 * The editor panel reports its width in cells of its code font, but draws a Box's width in the
 * width of its text's "0", so a grid worked out in cells stops short of the panel's right edge.
 * There each tile starts at MIN_TILE and grows to share its row, so the panel decides how many fit.
 */
const isFluid = () => SURFACE === 'vscode'
/** Most items the "Removed from your board" list shows at once. */
const HIDDEN_ROWS = 20

/** What is off the board (closed, cleared, or a program's run), one row each, with a way back. */
function drawHidden(E: E, hidden: Tile[], now: number, act: BoardActions) {
  const { Box, Text } = E
  const rest = hidden.length - HIDDEN_ROWS
  return (
    <Box flexDirection="column" gap={1}>
      <Text color={GRAY} weight="semibold">Removed from your board</Text>
      {hidden.slice(0, HIDDEN_ROWS).map(t => (
        <Box key={`hidden:${t.id}`} flexDirection="row" alignItems="center" gap={1}>
          {chip(E, { key: `add:${t.id}`, icon: 'plus', word: 'Put back', onPress: () => act.restore(t.id) })}
          <Box flexShrink={1}>
            <Text wrap="truncate-end">{t.title}</Text>
          </Box>
          <Text color={GRAY} wrap="truncate-end">· {t.sourceName} · {ago(t.changedAt, now)}</Text>
        </Box>
      ))}
      {rest > 0 ? <Text color={GRAY}>{`${rest} more`}</Text> : null}
    </Box>
  )
}

function drawBoard(E: E, v: BoardView, act: BoardActions) {
  const { Box, Text } = E
  const { tiles, pinned, newCount, more, hidden } = v.board
  const pinnedTiles = tiles.filter(t => t.isPinned)
  const others = tiles.filter(t => !t.isPinned)
  const cols = Math.max(1, Math.floor((v.columns + GAP) / (MIN_TILE + GAP)))
  const width = Math.floor((v.columns - GAP * (cols - 1)) / cols)
  const grid = (list: Tile[], key: string) =>
    isFluid() ? (
      // Each tile keeps a row below it, as rowGap would, so the slots that wrap past the last row take no room.
      <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={GAP}>
        {list.map(t => drawTile(E, t, width, v.expanded.includes(t.id), v.now, v.seenAt, act))}
        {Array.from({ length: SLOTS }, (_, i) => (
          <Box key={`${key}:slot${i}`} width={MIN_TILE} height={0} paddingX={1} flexGrow={1} flexShrink={1} minWidth={0} />
        ))}
      </Box>
    ) : (
      <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={GAP} rowGap={1}>
        {list.map(t => drawTile(E, t, width, v.expanded.includes(t.id), v.now, v.seenAt, act))}
      </Box>
    )
  const frozen = v.state.frozen !== undefined
  const undo = v.state.undo && v.now - v.state.undo.at < 60_000 ? v.state.undo : undefined

  const chips: Chip[] = [
    { key: 'refresh', icon: 'refresh', word: 'Refresh', onPress: act.refresh },
    frozen
      ? { key: 'freeze', icon: 'play', word: `Frozen · ${newCount} new`, onPress: act.freeze }
      : { key: 'freeze', icon: 'pause', word: 'Freeze', onPress: act.freeze },
    { key: 'clear', icon: 'eraser', word: 'Clear board', onPress: act.clear, isOff: tiles.length === pinned },
  ]
  if (undo) chips.push({ key: 'undo', icon: 'undo', word: undo.action === 'remove' ? 'Tile hidden · Undo' : 'Undo', onPress: act.undo })
  // What is off the board, one press away on every surface: it opens the list under the board.
  if (hidden.length > 0) {
    chips.push({ key: 'hidden', icon: v.showHidden ? 'less' : 'more', word: `Hidden (${hidden.length})`, onPress: act.showHidden })
  }

  const count = [
    `${tiles.length} on your board`,
    pinned > 0 ? `${pinned} pinned` : '',
    v.readAt ? `Updated ${ago(v.readAt, v.now)}` : 'Reading your sessions',
  ].filter(Boolean).join(' · ')

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" justifyContent="space-between" gap={1}>
        <Text color={GRAY}>{count}</Text>
        <Box flexDirection="row" flexWrap="wrap" gap={1}>{chips.map(c => chip(E, c))}</Box>
      </Box>
      {pinnedTiles.length ? <Text color={GRAY} weight="semibold">Pinned</Text> : null}
      {pinnedTiles.length ? grid(pinnedTiles, 'grid:pinned') : null}
      {pinnedTiles.length && others.length ? <Text color={GRAY} weight="semibold">Everything else</Text> : null}
      {others.length ? grid(others, 'grid:rest') : null}
      {more > 0 || (v.showAll && !v.state.frozen) ? (
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {more > 0 ? chip(E, { key: 'more', icon: 'more', word: `Show ${more} more`, onPress: act.showAll }) : null}
          {v.showAll && !v.state.frozen ? chip(E, { key: 'more', icon: 'less', word: 'Show fewer', onPress: act.showAll }) : null}
        </Box>
      ) : null}
      {v.showHidden && hidden.length > 0 ? drawHidden(E, hidden, v.now, act) : null}
      <Text color={GRAY} size="caption">Ensemble · github.com/kovza/ensemble</Text>
    </Box>
  )
}

/** Most messages the side panel draws; older ones are left out. */
const MAX_MESSAGES = 400

/** A conversation to draw; `state` says it is still loading or could not be read. */
export type Chat = { title: string; messages: ChatMessage[]; isCut: boolean; state?: 'loading' | 'failed' }

function drawConversation(E: E, chat: Chat, columns: number, isBeside: boolean, act: BoardActions) {
  const { Box, Text, Markdown } = E
  const { messages, isCut } = chat
  const shown = messages.slice(-MAX_MESSAGES)
  const isShort = isCut || messages.length > shown.length
  const leave: Chip = isBeside
    ? { key: 'close', icon: 'close', word: 'Close', onPress: act.close }
    : { key: 'close', icon: 'back', word: 'Board', onPress: act.close }
  return (
    // On the editor panel a conversation in the board's place takes the panel's own width (see isFluid).
    <Box flexDirection="column" gap={1} width={isFluid() && !isBeside ? undefined : columns} flexShrink={isFluid() && isBeside ? 0 : undefined}>
      <Box flexDirection="row" alignItems="center" gap={1}>
        {isBeside ? null : chip(E, leave)}
        <Box flexGrow={1}>
          <Text weight="semibold">{chat.title}</Text>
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
              <Text>{m.text}</Text>
            </Box>
          </Box>
        ) : (
          <Box key={`m${i}`} flexDirection="column" gap={1}>
            {m.text ? <Markdown text={m.text} /> : null}
            {m.question ? drawQuestion(E, `cq:${i}`, m.question) : null}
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
  if (v.columns < SPLIT_AT) return drawConversation(E, chat, v.columns, false, act)
  const side = Math.min(80, Math.max(44, Math.floor(v.columns * 0.4)))
  const left = v.columns - side - GAP
  return (
    <Box flexDirection="row" columnGap={GAP} alignItems="flex-start">
      {isFluid() ? (
        // The board takes what the conversation leaves, up to the panel's right edge.
        <Box width={0} flexGrow={1} flexShrink={1} minWidth={0}>{drawBoard(E, { ...v, columns: left }, act)}</Box>
      ) : (
        <Box width={left}>{drawBoard(E, { ...v, columns: left }, act)}</Box>
      )}
      {drawConversation(E, chat, side, true, act)}
    </Box>
  )
}

export type BandView = { shown: number; needYou: number; readAt: number }

/** The row above the prompt: what is on the board, and the way in. */
export function drawBand(E: E, surface: RenderSurface, v: BandView, openBoard: () => void) {
  useSurface(surface)
  const { Box, Text } = E
  return (
    <Box flexDirection="row" alignItems="center" gap={1}>
      <Text weight="semibold">Ensemble</Text>
      <Box flexShrink={1} flexDirection="row" gap={1}>
        <Text color={GRAY} wrap="truncate-end">· {v.readAt ? `${v.shown} on your board` : 'Reading your sessions'}</Text>
        {v.needYou > 0 ? <Text color="warning" wrap="truncate-end">· {v.needYou} {v.needYou === 1 ? 'needs' : 'need'} you</Text> : null}
      </Box>
      {chip(E, { key: 'open-board', icon: 'board', word: 'Open board', onPress: openBoard })}
    </Box>
  )
}
