import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import { CLOUD_TOOLS } from './cloud'
import { engineOf } from './register'

/** A stand-in for `$` that records the tools it was asked to call. */
function fakeEngine() {
  const called: string[] = []
  const $ = { tool: { call: async (input: { tool: string }) => { called.push(input.tool); return { ok: true } } } }
  return { $: $ as unknown as EngineInterface, called }
}

test('the reading files can call only the two read-only cloud tools', async () => {
  const { $, called } = fakeEngine()
  const io = engineOf($)
  for (const tool of ['Bash', 'Write', 'mcp__claude-code-remote__send_message', 'mcp__claude-code-remote__archive_session']) {
    const answer = await io.tool.call({ tool } as unknown as Parameters<typeof io.tool.call>[0]).then(() => 'answered', () => 'refused')
    expect(answer).toBe('refused')
  }
  expect(called).toEqual([])
  for (const tool of CLOUD_TOOLS) await io.tool.call({ tool, mine: true } as unknown as Parameters<typeof io.tool.call>[0])
  expect(called).toEqual([...CLOUD_TOOLS])
})
