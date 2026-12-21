import { expect, test } from 'claude-code/testing'
import { asksPerson, isRealUserPrompt, parseConversation, parseDigest, parseLive, threadIn, typedText, startedByAnother } from './transcript'

// Synthetic fixtures only: invented text, no real paths or content.
let n = 0
const ts = () => new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString()
const jsonl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n')
const user = (content: unknown, extra: object = {}) => ({ type: 'user', cwd: '/work/demo', timestamp: ts(), message: { role: 'user', content }, ...extra })
const asst = (mid: string, content: object[], extra: object = {}) => ({ type: 'assistant', cwd: '/work/demo', timestamp: ts(), uuid: `u-${n}`, message: { id: mid, role: 'assistant', content }, ...extra })
const say = (text: string) => ({ type: 'text', text })
const use = (id: string, name: string, input: object = {}) => ({ type: 'tool_use', id, name, input })
const result = (id: string, content: string, extra: object = {}) => user([{ type: 'tool_result', tool_use_id: id, content }], extra)

const askInput = {
  questions: [{
    question: 'Which color?',
    header: 'Color',
    multiSelect: true,
    options: [{ label: 'Red (Recommended)', description: 'warm' }, { label: 'Blue', description: 'cool' }, { label: 'Green (recommended) ' }],
  }],
}
const cleanOptions = [
  { label: 'Red', description: 'warm', isRecommended: true },
  { label: 'Blue', description: 'cool', isRecommended: false },
  { label: 'Green', isRecommended: true },
]

test('title precedence: custom over ai over first prompt', async () => {
  const base = [user('  hello   there\n friend '), asst('m1', [say('hi')])]
  expect(parseDigest('s', jsonl(...base)).title).toBe('hello there friend')
  expect(parseDigest('s', jsonl(...base, { type: 'ai-title', aiTitle: 'AI one' }, { type: 'ai-title', aiTitle: 'AI two' })).title).toBe('AI two')
  expect(parseDigest('s', jsonl({ type: 'custom-title', customTitle: 'Mine' }, ...base, { type: 'ai-title', aiTitle: 'AI' })).title).toBe('Mine')
  expect(parseDigest('s', jsonl(user('x'.repeat(300)))).title.length).toBe(200)
  expect(parseDigest('s', '').title).toBe('')
})

test('tail mode skips the cut first line and broken lines', async () => {
  const text = jsonl(user('first prompt'), asst('m1', [say('one')]), asst('m2', [say('two')]))
  const cut = text.slice(10) + '\n{not json'
  const d = parseDigest('s', cut, { isTail: true })
  // The prompt was cut off, so the title falls back to Claude's first line, marked as weak.
  expect(d.title).toBe('one')
  expect(d.titleFrom).toBe('reply')
  expect(d.lastReply).toBe('two')
  expect(d.cwd).toBe('/work/demo')
  expect(d.lastActivityMs > 0).toBe(true)
  expect(parseDigest('s', text).title).toBe('first prompt')
  expect(parseDigest('s', text).titleFrom).toBe('prompt')
})

test('lastReply joins rows of the latest message with text, skipping sidechains', async () => {
  const d = parseDigest('s', jsonl(
    user('go'),
    asst('m1', [say('old reply')]),
    user('again'),
    asst('m2', [{ type: 'thinking', thinking: '' }]),
    asst('m2', [say('  part one ')]),
    asst('m2', [use('t1', 'Read')]),
    result('t1', 'file body'),
    asst('m3', [say('part two')]),
    asst('m3', [say('part three')]),
    asst('side', [say('from a subagent')], { isSidechain: true }),
  ))
  expect(d.lastReply).toBe('part two\n\npart three')
  expect(d.endedWith).toBe('reply')
  const d2 = parseDigest('s', jsonl(user('go'), asst('m1', [say(' a ')]), asst('m1', [use('t', 'Bash')]), asst('m1', [say('b')])))
  expect(d2.lastReply).toBe('a\n\nb')
})

test('pending question with Recommended stripped', async () => {
  const d = parseDigest('s', jsonl(user('pick one'), asst('m1', [say('Choosing.')]), asst('m1', [use('q1', 'AskUserQuestion', askInput)])))
  expect(d.pending).toBe('question')
  expect(d.endedWith).toBe('tool')
  expect(d.question).toEqual({ question: 'Which color?', header: 'Color', options: cleanOptions, multiSelect: true, isAnswered: false, answers: [] })
})

test('answered question maps answers from toolUseResult', async () => {
  const d = parseDigest('s', jsonl(
    user('pick'),
    asst('m1', [use('q1', 'AskUserQuestion', askInput)]),
    result('q1', 'ignored', { toolUseResult: { answers: { 'Which color?': 'Red, Blue' } } }),
    asst('m2', [say('Got it.')]),
  ))
  expect(d.pending).toBe('none')
  expect(d.question?.isAnswered).toBe(true)
  expect(d.question?.answers).toEqual(['Red', 'Blue'])
  // a later real prompt drops an answered question
  const later = parseDigest('s', jsonl(
    user('pick'), asst('m1', [use('q1', 'AskUserQuestion', askInput)]),
    result('q1', 'x', { toolUseResult: { answers: { 'Which color?': 'Blue' } } }),
    asst('m2', [say('ok')]), user('next task'), asst('m3', [say('done')]),
  ))
  expect(later.question).toBeUndefined()
})

test('answered question falls back to result text, keeps typed answers', async () => {
  const mk = (answer: string) => parseDigest('s', jsonl(
    user('pick'),
    asst('m1', [use('q1', 'AskUserQuestion', askInput)]),
    result('q1', `User has answered your questions: "Which color?"="${answer}". You can now continue.`),
  ))
  expect(mk('green').question?.answers).toEqual(['Green'])
  expect(mk('Something "else", maybe').question?.answers).toEqual(['Something "else", maybe'])
  expect(mk('Blue').endedWith).toBe('user')
})

test('plan pending only in the last turn', async () => {
  const pending = parseDigest('s', jsonl(user('plan it'), asst('m1', [use('p1', 'ExitPlanMode', { plan: 'steps' })])))
  expect(pending.pending).toBe('plan')
  const stale = parseDigest('s', jsonl(user('plan it'), asst('m1', [use('p1', 'ExitPlanMode', {})]), user('never mind'), asst('m2', [say('ok')])))
  expect(stale.pending).toBe('none')
  const done = parseDigest('s', jsonl(user('plan it'), asst('m1', [use('p1', 'ExitPlanMode', {})]), result('p1', 'approved')))
  expect(done.pending).toBe('none')
})

test('error and interrupted endings', async () => {
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [say('API Error: boom')], { isApiErrorMessage: true }))).endedWith).toBe('error')
  expect(parseDigest('s', jsonl(user('go'), { type: 'system', subtype: 'api_error', timestamp: ts() })).endedWith).toBe('error')
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [say('wor')]), user([say('[Request interrupted by user]')]))).endedWith).toBe('interrupted')
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [say('hi')]), { type: 'attachment', timestamp: ts() }, { type: 'last-prompt' })).endedWith).toBe('reply')
  expect(parseDigest('s', jsonl(user('go'))).endedWith).toBe('user')
  expect(parseDigest('s', jsonl({ type: 'ai-title', aiTitle: 't' })).endedWith).toBe('unknown')
})

test('sidechain rows are ignored for ending, question and reply', async () => {
  const d = parseDigest('s', jsonl(
    user('go'),
    asst('m1', [say('main reply')]),
    asst('x', [use('q9', 'AskUserQuestion', askInput)], { isSidechain: true }),
    user('sub prompt', { isSidechain: true }),
  ))
  expect(d.endedWith).toBe('reply')
  expect(d.lastReply).toBe('main reply')
  expect(d.question).toBeUndefined()
  expect(d.pending).toBe('none')
})

test('background work and awaiting peer', async () => {
  const bg = parseDigest('s', jsonl(user('go'), asst('m1', [say('started')]), { type: 'system', subtype: 'turn_duration', pendingBackgroundAgentCount: 2 }, { type: 'system', subtype: 'stop_hook_summary' }))
  expect(bg.hasBackgroundWork).toBe(true)
  const old = parseDigest('s', jsonl(user('go'), { type: 'system', subtype: 'turn_duration', pendingBackgroundAgentCount: 2 }, user('again'), asst('m1', [say('ok')])))
  expect(old.hasBackgroundWork).toBe(false)
  const peer = parseDigest('s', jsonl(user('ask them'), asst('m1', [use('t1', 'mcp__remote__send_message')]), result('t1', 'sent'), asst('m2', [say('Waiting.')])))
  expect(peer.isAwaitingPeer).toBe(true)
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [use('t1', 'Bash')]))).isAwaitingPeer).toBe(false)
})

test('real user prompts exclude injected rows', async () => {
  expect(isRealUserPrompt(user('typed'))).toBe(true)
  expect(isRealUserPrompt(user('typed', { isMeta: true }))).toBe(false)
  expect(isRealUserPrompt(user('<wake reason="x">hi</wake>', { textNotTyped: true }))).toBe(false)
  expect(isRealUserPrompt(user('hello', { origin: { kind: 'peer' } }))).toBe(false)
  expect(isRealUserPrompt(user('<command-name>/clear</command-name>'))).toBe(false)
  expect(isRealUserPrompt(user('hi', { isSidechain: true }))).toBe(false)
})

test('conversation keeps typed text and joined replies, drops injected rows', async () => {
  const conv = parseConversation(jsonl(
    { type: 'ai-title', aiTitle: 't' },
    user('<local-command-caveat>Caveat</local-command-caveat>', { isMeta: true }),
    user('<command-name>/model</command-name>'),
    user('<local-command-stdout>done</local-command-stdout>'),
    user([{ type: 'image', source: {} }, say('look <system-reminder>hidden</system-reminder> here')]),
    user('<system-reminder>only a reminder</system-reminder>'),
    user('<task-notification>bg done</task-notification>'),
    asst('m1', [{ type: 'thinking', thinking: '' }]),
    asst('m1', [say('first')]),
    asst('m1', [use('t1', 'Read')]),
    result('t1', 'body'),
    asst('m1', [say('second')]),
    asst('m2', [say('   ')]),
    asst('m3', [use('q1', 'AskUserQuestion', askInput)]),
    result('q1', 'x', { toolUseResult: { answers: { 'Which color?': 'Teal please' } } }),
    user([say('[Request interrupted by user]')]),
    user('skill body', { isMeta: true }),
    asst('side', [say('sidechain')], { isSidechain: true }),
    user('thanks'),
  ))
  expect(conv.map((m) => [m.role, m.text])).toEqual([
    ['user', 'look  here'],
    ['assistant', 'first\n\nsecond'],
    ['assistant', ''],
    ['user', 'thanks'],
  ])
  expect(conv[2]?.question?.answers).toEqual(['Teal please'])
  expect(conv[2]?.question?.isAnswered).toBe(true)
})

test('parseLive', async () => {
  expect(parseLive(JSON.stringify({ sessionId: 'abc', status: 'waiting', waitingFor: 'approve', name: 'n', cwd: '/w', updatedAt: 5, statusUpdatedAt: 9, pid: 1 })))
    .toEqual({ sessionId: 'abc', status: 'waiting', waitingFor: 'approve', name: 'n', cwd: '/w', updatedAt: 9 })
  expect(parseLive(JSON.stringify({ sessionId: 'abc', status: 'idle' }))).toEqual({ sessionId: 'abc', status: 'idle', updatedAt: 0 })
  expect(parseLive(JSON.stringify({ status: 'busy' }))).toBeUndefined()
  expect(parseLive(JSON.stringify({ sessionId: 'abc', status: 'sleeping' }))).toBeUndefined()
  expect(parseLive('{oops')).toBeUndefined()
})

test('a woken session names its Project thread; quotes and tool output never do', async () => {
  const wake = (key: string) => user(`<wake reason="mention">\n<relay from="coordinator">hi</relay>\n<thread ts="${key}">\n  note\n</thread>\n</wake>`)
  expect(parseDigest('s', jsonl(wake('thread-1'), asst('m1', [say('On it.')]))).threadKey).toBe('thread-1')
  // The first wake names it; a later one in the same file is the same thread.
  expect(parseDigest('s', jsonl(wake('thread-1'), asst('m1', [say('a')]), wake('thread-2'))).threadKey).toBe('thread-1')
  // Not a wake row: typed text that quotes one, a tool result holding one, a side task's row.
  const quoted = 'Look: <wake reason="mention"><thread ts="thread-9">'
  expect(parseDigest('s', jsonl(user(quoted), asst('m1', [say('ok')]))).threadKey).toBeUndefined()
  const inResult = `<wake reason="mention"><thread ts="thread-9">`
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [use('t1', 'Bash')]), result('t1', inResult))).threadKey).toBeUndefined()
  expect(parseDigest('s', jsonl(user(inResult, { isSidechain: true }), asst('m1', [say('ok')]))).threadKey).toBeUndefined()
  expect(parseDigest('s', jsonl(user('plain prompt'), asst('m1', [say('ok')]))).threadKey).toBeUndefined()
})

test('a session another started is told by its starting relay, and a slice cut anywhere yields its first wake thread', async () => {
  const started = user('<relay from="coordinator" reason="spawn">\n<note>Build it.</note>\n</relay>')
  expect(startedByAnother(jsonl(started, asst('m1', [say('ok')])))).toBe(true)
  expect(startedByAnother(jsonl(user('Look: <relay reason="spawn">'), asst('m1', [say('ok')])))).toBe(false)
  expect(startedByAnother(jsonl(user('go'), asst('m1', [use('t1', 'Bash')]), result('t1', '<relay reason="spawn">')))).toBe(false)
  const wake = user('<wake reason="mention">\n<thread ts="thread-7">\n</thread>\n</wake>')
  const text = jsonl(started, asst('m1', [say('<thread ts="thread-0"> quoted in a reply')]), wake, asst('m2', [say('done')]))
  expect(threadIn('\n' + text + '\n')).toBe('thread-7')
  // Cut through the wake row: it is not whole, so nothing is read from it.
  const cut = text.indexOf('thread-7')
  expect(threadIn(text.slice(0, cut))).toBeUndefined()
  expect(threadIn(text.slice(cut))).toBeUndefined()
})

test('a thread id may be dotted, and a slice full of quoted tags is searched in linear time', async () => {
  const wake = user('<wake reason="mention">\n<thread ts="1700000000.000200">\n</thread>\n</wake>')
  expect(parseDigest('s', jsonl(wake, asst('m1', [say('ok')]))).threadKey).toBe('1700000000.000200')
  // One huge line of quoted tags, cut at the slice's end, then many short ones: each line is looked at once.
  const quoted = '<thread ts="x">'.repeat(80_000)
  const lines = '\n' + jsonl(...Array.from({ length: 2_000 }, () => asst('m', [say(quoted.slice(0, 600))]))) + '\n' + quoted
  const started = Date.now()
  expect(threadIn(lines)).toBeUndefined()
  expect(threadIn('\n' + JSON.stringify({ type: 'assistant', message: { content: quoted } }) + '\n')).toBeUndefined()
  expect(Date.now() - started).toBeLessThan(500)
})

test('asksPerson: a reply ending in a question', async () => {
  expect(asksPerson('Done with the parser.\n\nWant me to push it?')).toBe(true)
  expect(asksPerson('Two ways to go.\n\n**Which option do you prefer?**')).toBe(true)
  expect(asksPerson('Should I rename the flag to "ready"?')).toBe(true)
  expect(asksPerson('Ready for review. Anything else?')).toBe(false)
})

test('asksPerson: asks the person to act or decide', async () => {
  const yes = [
    'The branch is pushed. Tell me when #5 is merged.',
    "I won't start D-3 until you tell me.",
    "Nothing more to do here until you've merged.",
    "I'll wait for you to say the merge is done.",
    'Waiting for your approval.',
    'Still waiting on your answer before the next step.',
    "Once you've reviewed it, I'll move on.",
    'Should I also update the changelog.',
    'Do you want the old file kept',
    'Would you like me to split it into two commits.',
    'Please merge #12 so I can rebase.',
    'Please review the plan in specs/PLAN.md.',
    'Please confirm the new port.',
    'It needs your decision: keep or drop the column.',
    "Both are fine, it's your call.",
    'Over to you.',
    'Let me know which of the two you prefer.',
  ]
  for (const reply of yes) expect([reply, asksPerson(reply)]).toEqual([reply, true])
})

test('asksPerson: the person in the third person, by pronoun', async () => {
  expect(asksPerson('T-007 waits until he says pull request 10 is merged.')).toBe(true)
  expect(asksPerson("I'm waiting for her answers.")).toBe(true)
  expect(asksPerson('The rebase stays parked until they merge.')).toBe(true)
  expect(asksPerson('Holding off: waiting for their approval.')).toBe(true)
  expect(asksPerson('The jobs finished after they ran twice.')).toBe(false)
})

test('asksPerson: finished work and soft offers do not ask', async () => {
  const no = [
    '',
    '   ',
    'All tests pass and the branch is merged.',
    "Fixed the bug.\n\nLet me know if you'd like any changes.",
    'Done. Tell me if you want more.',
    "Added the flag. If you'd like, I can also add a test for it.",
    'Merged and deployed. Happy to help further.',
    'Wrote the summary. Let me know what you think!',
  ]
  for (const reply of no) expect([reply, asksPerson(reply)]).toEqual([reply, false])
  // A soft offer after a real question does not hide the question.
  expect(asksPerson("Should I keep the old API? Let me know if you'd like anything else.")).toBe(true)
  // An offer that still asks for an act counts.
  expect(asksPerson('If you want this in main, please merge #5.')).toBe(true)
})

test('asksPerson: only the end counts, code and quotes ignored, markdown ignored', async () => {
  expect(asksPerson('Can this be simpler?\n\nI simplified it and the tests pass.')).toBe(false)
  expect(asksPerson('Here is the check:\n\n```js\nconst ok = a ? b : c?\n```')).toBe(false)
  expect(asksPerson('The prompt now reads `Continue?`')).toBe(false)
  expect(asksPerson('The dialog title is now "Delete file?"')).toBe(false)
  expect(asksPerson('Summary:\n\n- moved the parser\n- **should I** drop the old one')).toBe(true)
  expect(asksPerson('> Over to you')).toBe(true)
  // Only the last ~400 characters of a long last paragraph count.
  expect(asksPerson('Should I go on? ' + 'The tests pass. '.repeat(40))).toBe(false)
})

test('asksPerson runs in linear time on large odd input', async () => {
  const inputs = ['word '.repeat(40000), '?'.repeat(200000), ' '.repeat(200000), 'until '.repeat(35000), '\n'.repeat(200000), '`'.repeat(200000), '"?'.repeat(100000)]
  for (const input of inputs) {
    const start = Date.now()
    asksPerson(input)
    expect(Date.now() - start < 200).toBe(true)
  }
})


test('a digest says when the reply asks the person something', async () => {
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [say('Done. Should I merge it?')]))).asksYou).toBe(true)
  expect(parseDigest('s', jsonl(user('go'), asst('m1', [say('Done. The tests pass.')]))).asksYou).toBeUndefined()
})

test('reminder blocks come out in linear time, and an unclosed one stays', async () => {
  const open = '<system-' + 'reminder>'
  const close = '</system-' + 'reminder>'
  const row = (text: string) => ({ type: 'user', message: { role: 'user', content: text } })
  expect(typedText(row(`a ${open}x${close} b ${open}y`))).toBe(`a  b ${open}y`)
  const odd = (open + 'z').repeat(40_000)
  const started = Date.now()
  typedText(row(odd))
  expect(Date.now() - started).toBeLessThan(200)
})

test('the latest reply keeps its time; a reply with no time, or a bad one, has none', async () => {
  const at = '2026-02-03T04:05:06.000Z'
  expect(parseDigest('r', jsonl(user('Go'), asst('m1', [say('Done')], { timestamp: at }))).lastReplyMs).toBe(Date.parse(at))
  expect(parseDigest('n', jsonl(user('Go'), asst('m1', [say('Done')], { timestamp: undefined }))).lastReplyMs).toBeUndefined()
  expect(parseDigest('b', jsonl(user('Go'), asst('m1', [say('Done')], { timestamp: 'soon' }))).lastReplyMs).toBeUndefined()
  // A later tool call is not a reply.
  const tool = jsonl(user('Go'), asst('m1', [say('Done')], { timestamp: at }), asst('m2', [use('t1', 'Read')], { timestamp: '2026-02-03T05:00:00.000Z' }))
  expect(parseDigest('t', tool).lastReplyMs).toBe(Date.parse(at))
})

test('a one-off run a program started is marked as from a program; a session a person typed in is not', async () => {
  const program = { entrypoint: 'sdk-cli', turnOrigin: 'sdk', promptSource: 'sdk' }
  expect(parseDigest('p', jsonl(user('Reply with OK.', program), asst('m1', [say('OK')]))).isFromProgram).toBe(true)
  // The same entry point driven by a person, as an app hosting Claude Code sends typed prompts.
  const person = { entrypoint: 'sdk-cli', turnOrigin: 'human', promptSource: 'sdk', origin: { kind: 'human' } }
  expect(parseDigest('h', jsonl(user('Fix it', person), asst('m1', [say('Done')]))).isFromProgram).toBeUndefined()
  // A person came in later.
  const joined = jsonl(user('Run it', program), asst('m1', [say('Ran')]), user('Now this', person), asst('m2', [say('OK')]))
  expect(parseDigest('j', joined).isFromProgram).toBeUndefined()
  expect(parseDigest('c', jsonl(user('Fix it', { entrypoint: 'cli' }), asst('m1', [say('Done')]))).isFromProgram).toBeUndefined()
  // A wake or a starting relay begins a Project thread's session, never a one-off run, however it is marked.
  const wake = '<wake reason="mention">\n<thread ts="t-1">\nnote\n</thread>\n</wake>'
  expect(parseDigest('w', jsonl(user(wake, program), asst('m1', [say('On it')]))).isFromProgram).toBeUndefined()
  const started = '<relay from="x" reason="spawn">\nStart the work\n</relay>'
  expect(parseDigest('s', jsonl(user(started, program), asst('m1', [say('Started')]))).isFromProgram).toBeUndefined()
  expect(parseDigest('t', jsonl(user('Run', { ...program, textNotTyped: true }), asst('m1', [say('Ran')]))).isFromProgram).toBeUndefined()
})
