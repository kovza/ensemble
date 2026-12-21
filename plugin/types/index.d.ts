// Shared types for Ensemble, and the contract for the values it keeps in $.state.

/** A tile's status, as the board shows it. */
export type Status = 'working' | 'needs-you' | 'waiting' | 'done' | 'failed'

/** One option of a question Claude asked with AskUserQuestion. */
export type QuestionOption = {
  label: string // without a trailing "(Recommended)"
  description?: string
  isRecommended: boolean
}

/** The latest question Claude asked in a session, answered or not. */
export type Question = {
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect: boolean
  isAnswered: boolean
  /** What the person picked (option labels) or typed; empty while unanswered. */
  answers: string[]
}

/** What one transcript says, as far as the board needs it. */
export type Digest = {
  id: string // the session id (the transcript's file name without .jsonl)
  title: string // custom title, else ai-title, else the first prompt, else Claude's first line, else ''
  /** Where the title came from; a weaker one may be replaced by one found earlier in the file. */
  titleFrom: 'custom' | 'ai' | 'prompt' | 'reply' | 'none'
  /** The project folder: the whole path while parsing, only its masked name once kept. */
  cwd?: string
  /** Claude's latest reply text in full ('' when there is none yet). */
  lastReply: string
  /** Epoch ms of the newest row with a timestamp (0 when none). */
  lastActivityMs: number
  /** Epoch ms of Claude's latest reply, when its row has a time. */
  lastReplyMs?: number
  /** The latest AskUserQuestion, when the last turn asked one. */
  question?: Question
  /** A tool call that waits on the person and has no result yet. */
  pending: 'question' | 'plan' | 'none'
  /** How the transcript currently ends. */
  endedWith: 'reply' | 'error' | 'interrupted' | 'tool' | 'user' | 'unknown'
  /** The last turn ended while background agents still ran. */
  hasBackgroundWork: boolean
  /** The last thing Claude did was message another session or agent and wait. */
  isAwaitingPeer: boolean
  /** The latest reply ends by asking the person for something: an answer, a decision, a merge or review. */
  asksYou?: boolean
  /**
   * A one-off run a program started (`claude -p`): its first prompt was sent by a program
   * (entrypoint `sdk-cli`, turn origin `sdk`) and no prompt in it came from a person.
   * Left off the board unless pinned.
   */
  isFromProgram?: boolean
  /**
   * The Project thread a woken session belongs to (its wake's `<thread ts>`). Each wake of a
   * thread starts a new session with its own transcript; the board shows one tile per thread.
   */
  threadKey?: string
  /** A cloud session, read through the claude-code-remote tools. */
  isCloud?: boolean
  /** A cloud session's status, as the remote list reports it. */
  cloudStatus?: Status
}

/** One message of a conversation, as the side panel draws it. */
export type ChatMessage = {
  role: 'user' | 'assistant'
  text: string
  /** Set on an assistant message that asked a question. */
  question?: Question
}

/** A running session's live state, from <config root>/sessions/<pid>.json. */
export type Live = {
  sessionId: string
  status: 'busy' | 'waiting' | 'idle'
  waitingFor?: string
  name?: string
  /** The project folder: only its masked name is kept. */
  cwd?: string
  updatedAt: number
}

/** One tile, ready to draw. */
export type Tile = {
  id: string
  source: 'claude-code' | 'cloud'
  sourceName: string // e.g. the project folder's name
  title: string
  status: Status
  lastReply: string
  changedAt: number
  isPinned: boolean
  /** When Claude last replied (0 when unknown): a closed tile returns after it. */
  repliedAt: number
  /** When its transcript was last written: a closed tile that needs the person returns after it. */
  wroteAt: number
  question?: Question
  /** A one-off run a program started: kept off the board unless pinned or added back. */
  isFromProgram?: boolean
}

/** The board's own rules state; kept in $.store across sessions. */
export type BoardState = {
  pins: string[]
  /** Items removed by Clear, with when; one returns only if it later needs the person. */
  hidden: Record<string, number>
  /** Items with no activity after this stay off the board (set by Clear). */
  floor: number
  /** Set while frozen: when, and the ids on the board at that moment. */
  frozen?: { at: number; ids: string[] }
  /** Items put back with "Put back" after they were taken off; Clear and Refresh empty it. */
  added?: string[]
  /** Tiles closed one by one (×), with when; one returns when it changes after that, or is put back. Refresh keeps them. */
  removed?: Record<string, number>
  /** One step of undo for Refresh, Clear or closing a tile (`ids`: the tile's thread, for a close). */
  undo?: { action: 'refresh' | 'clear' | 'remove'; at: number; before: Omit<BoardState, 'undo'>; ids?: string[] }
}

declare module 'claude-code' {
  interface PluginState {
    'ensemble-board': {
      /** Digests of the newest transcripts plus live state, refreshed by the timer. */
      feed: Shaped<{ digests: Digest[]; live: Live[]; readAt: number }>
      board: Shaped<BoardState>
      /** The session whose conversation the side panel shows. */
      openId: string
      /** Tiles whose reply is shown in full. */
      expanded: string[]
      /** Bumped when a cloud conversation finished loading, to redraw the board. */
      loaded: number
      /** What the person asked the board to show: every item ("Show N more"), the hidden ones ("Hidden (N)"). */
      view: Shaped<{ showAll: boolean; showHidden: boolean }>
      /** When the board was opened before this time: items changed since then carry a dot. */
      seenAt: number
    }
  }
}
