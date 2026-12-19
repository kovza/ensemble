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
  title: string // custom title, else ai-title, else the first prompt, else the first task note, else Claude's first line, else ''
  /** Where the title came from; a weaker one may be replaced by one found earlier in the file. */
  titleFrom: 'custom' | 'ai' | 'prompt' | 'note' | 'reply' | 'none'
  /** The project folder: the whole path while parsing, only its masked name once kept. */
  cwd?: string
  /** Claude's latest reply text in full ('' when there is none yet). */
  lastReply: string
  /** Epoch ms of the newest row with a timestamp (0 when none). */
  lastActivityMs: number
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
  asksYou: boolean
  /** Read whole, it is a throwaway: one prompt at most, no tool use, a short reply and no question. */
  isTrivial: boolean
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
  question?: Question
  /** The person stopped the last turn (shown as Stopped, not Failed). */
  isInterrupted: boolean
  /** A throwaway session, hidden unless the person shows hidden ones. */
  isTrivial: boolean
}

/** What the person narrowed the board to, for this session. */
export type Filters = {
  query: string
  status: '' | 'needs-you' | 'working' | 'done'
  source: '' | 'local' | 'cloud'
  /** The Done lane is open, and its items older than a day too. */
  showDone: boolean
  showOlder: boolean
  /** Throwaway sessions are shown. */
  showTrivial: boolean
  /** Presentation mode: folder names, paths, links, emails and handles are masked. */
  isPresenting: boolean
  /** The "…" menu is open. */
  isMenuOpen: boolean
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
  /** One step of undo for Refresh or Clear. */
  undo?: { action: 'refresh' | 'clear' | 'hide'; at: number; before: Omit<BoardState, 'undo'> }
}

declare module 'claude-code' {
  interface PluginState {
    ensemble: {
      /** Digests of the newest transcripts plus live state, refreshed by the timer. */
      feed: Shaped<{ digests: Digest[]; live: Live[]; readAt: number }>
      board: Shaped<BoardState>
      /** The session whose conversation the side panel shows. */
      openId: string
      /** Bumped when a cloud conversation finished loading, to redraw the board. */
      loaded: number
      /** Search, status and source filters, open lanes and presentation mode. */
      filters: Shaped<Filters>
    }
  }
}
