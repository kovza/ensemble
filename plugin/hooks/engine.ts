// The part of Claude Code that the reading files are handed: no state, no UI, no store.
import type { EngineInterface } from 'claude-code'

/**
 * Every call the reading files (sources.ts, cloud.ts) make to Claude Code:
 * reading files, masking text, the clock, and the two read-only cloud tools.
 * `engineOf` in register.tsx makes them from `$` and refuses any other tool.
 */
export type Engine = {
  fs: {
    list: EngineInterface['fs']['list']
    readFile: EngineInterface['fs']['read']
    stat: EngineInterface['fs']['stat']
  }
  session: Pick<EngineInterface['session'], 'info' | 'redact'>
  clock: Pick<EngineInterface['clock'], 'now' | 'sleep'>
  tool: Pick<EngineInterface['tool'], 'call' | 'list'>
}
