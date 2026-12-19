import { expect, test } from 'claude-code/testing'
import { excerpt, linksOf, plainText, present, shortTitle } from './text'

// Synthetic fixtures only: invented names (demo-app, someone) and example.com.
const gh = (path: string) => 'https://github.com/someone/demo-app/' + path

test('plainText: emphasis, code spans, snake_case', async () => {
  expect(plainText('This is **bold**, __strong__, *soft* and _light_.')).toBe('This is bold, strong, soft and light.')
  expect(plainText('Set `max_items` and my_var_name in demo_app.')).toBe('Set max_items and my_var_name in demo_app.')
  expect(plainText('Run `a*b*c` then `x | y`; 2 * 3 stays.')).toBe('Run a*b*c then x | y; 2 * 3 stays.')
  expect(plainText('~~old~~ new')).toBe('old new')
  expect(plainText('unclosed `tick here')).toBe('unclosed tick here')
})

test('plainText: headings, quotes, lists, rules, tables', async () => {
  const md = [
    '# Title',
    '## Next steps ##',
    '> quoted line',
    '> > nested',
    '- one',
    '* two',
    '+ three',
    '1. first',
    '2) second',
    '- [x] done',
    '---',
    '* * *',
    '| Name | Count |',
    '|:-----|------:|',
    '| demo | 3 |',
    'Text after.',
  ].join('\n')
  expect(plainText(md)).toBe('Title Next steps quoted line nested one two three first second done Name Count demo 3 Text after.')
  expect(plainText('Issue #12 stays')).toBe('Issue #12 stays')
})

test('plainText: a fenced block is dropped, closed or not', async () => {
  expect(plainText('Before.\n```ts\nconst secretish = 1\n```\nAfter.')).toBe('Before. After.')
  expect(plainText('Before.\n~~~\ncode\n~~~\nAfter.')).toBe('Before. After.')
  expect(plainText('Before.\n```\nnever closed\nmore')).toBe('Before.')
})

test('plainText: entities, including a literal &gt; ##', async () => {
  expect(plainText('&gt; ## Summary\nAll good &amp; done.')).toBe('Summary All good & done.')
  expect(plainText('Done. &gt; ## Next')).toBe('Done. Next')
  expect(plainText('a &lt; b &quot;q&quot; it&#39;s&nbsp;fine')).toBe('a < b "q" it\'s fine')
  expect(plainText('&amp;gt; stays once decoded')).toBe('&gt; stays once decoded')
})

test('plainText: links keep their text, bare URLs go without stray punctuation', async () => {
  expect(plainText('See [the docs](https://example.com/docs) now.')).toBe('See the docs now.')
  expect(plainText('![a chart](https://example.com/c.png)')).toBe('a chart')
  expect(plainText('Opened https://example.com/a/b?x=1 for you.')).toBe('Opened for you.')
  expect(plainText('Merged (https://example.com/pr/1).')).toBe('Merged.')
  expect(plainText('Merged (see https://example.com/pr/1).')).toBe('Merged (see).')
  expect(plainText('Docs: https://example.com/docs.')).toBe('Docs.')
  expect(plainText('Link <https://example.com> here')).toBe('Link here')
  expect(plainText('**https://example.com/x**')).toBe('')
  expect(plainText('Two: https://example.com/a, https://example.com/b.')).toBe('Two.')
})

test('plainText: whitespace collapses and empty input stays empty', async () => {
  expect(plainText('  a\n\n\tb   c  \r\n d ')).toBe('a b c d')
  expect(plainText('')).toBe('')
  expect(plainText('---\n\n')).toBe('')
})

test('excerpt: whole sentences from the end within max', async () => {
  const md = 'First sentence here. Second one is here! Is this the ask?'
  expect(excerpt(md)).toBe('First sentence here. Second one is here! Is this the ask?')
  expect(excerpt(md, 40)).toBe('Second one is here! Is this the ask?')
  expect(excerpt(md, 20)).toBe('Is this the ask?')
  expect(excerpt('Done (all of it.) Next? Yes.', 12)).toBe('Next? Yes.')
  expect(excerpt('')).toBe('')
  expect(excerpt('```\nonly code\n```')).toBe('')
})

test('excerpt: a last sentence longer than max is cut on a word with a leading …', async () => {
  const long = 'Intro. ' + 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron'
  const out = excerpt(long, 30)
  expect(out.startsWith('…')).toBe(true)
  expect(out.length <= 30).toBe(true)
  expect(out.endsWith('xi omicron')).toBe(true)
  expect(long.endsWith(out.slice(1))).toBe(true)
  expect(out.slice(1).startsWith(' ')).toBe(false)
  // The piece starts at a word start.
  const before = long[long.length - out.length]
  expect(before).toBe(' ')
})

test('linksOf: PR, issue, commit and other labels', async () => {
  const md = [
    'PR ' + gh('pull/17'),
    'files ' + gh('pull/17/files'),
    'issue [three](' + gh('issues/3') + ')',
    'commit ' + gh('commit/0123456789abcdef0123456789abcdef01234567') + '.',
    'docs https://www.example.com/a/b?q=1#top',
    'more https://docs.example.org:8080/x',
  ].join('\n')
  expect(linksOf(md, 10)).toEqual([
    { label: 'PR #17', kind: 'pr' },
    { label: 'Issue #3', kind: 'issue' },
    { label: 'Commit 0123456', kind: 'commit' },
    { label: 'example.com', kind: 'link' },
    { label: 'docs.example.org', kind: 'link' },
  ])
  expect(linksOf('Review ' + gh('pull/9#discussion_r1'))).toEqual([{ label: 'PR #9', kind: 'pr' }])
  expect(linksOf(gh('tree/main/src'))).toEqual([{ label: 'github.com', kind: 'link' }])
})

test('linksOf: dedupe, max, order, and labels hold no owner, repo, path or query', async () => {
  const md = 'a https://example.com/1 b https://example.com/2 c ' + gh('pull/1') + ' d https://example.net e https://example.org'
  const chips = linksOf(md)
  expect(chips.map((c) => c.label)).toEqual(['example.com', 'PR #1', 'example.net'])
  expect(linksOf(md, 1).length).toBe(1)
  expect(linksOf(md, 0)).toEqual([])
  for (const c of linksOf(md, 10)) {
    expect(c.label.includes('someone')).toBe(false)
    expect(c.label.includes('demo-app')).toBe(false)
    expect(c.label.includes('/')).toBe(false)
    expect(c.label.includes('?')).toBe(false)
  }
  expect(linksOf('[rel](./local/file.md) and `code` only')).toEqual([])
  expect(linksOf('```\nhttps://example.com\n```')).toEqual([])
  expect(linksOf('')).toEqual([])
})

test('shortTitle: first non-empty line, first sentence, cut with …', async () => {
  expect(shortTitle('\n\n# Fix the login form. Then ship it.\nmore')).toBe('Fix the login form.')
  expect(shortTitle('Hi. Fix the login form today')).toBe('Hi. Fix the login form today')
  expect(shortTitle('')).toBe('')
  expect(shortTitle('```\ncode\n```\n**Real** title')).toBe('Real title')
  const long = 'Refactor the demo-app settings page so that every field, label and button lines up'
  const t = shortTitle(long, 40)
  expect(t).toBe('Refactor the demo-app settings page so…')
  expect(t.length <= 40).toBe(true)
  expect(shortTitle('Please update the files, tests, and docs today', 26)).toBe('Please update the files…')
  expect(shortTitle('Supercalifragilisticexpialidocious', 10)).toBe('Supercali…')
  expect(shortTitle('Short one', 72)).toBe('Short one')
})

test('present: aliases, whole word, case-insensitive, longest first, escaped', async () => {
  const aliases = new Map([
    ['demo-app', 'Project A'],
    ['demo-app-web', 'Project B'],
    ['c++lib', 'Project C'],
  ])
  expect(present('Working in demo-app and Demo-App-Web.', aliases)).toBe('Working in Project A and Project B.')
  expect(present('demo-application and mydemo-app stay', aliases)).toBe('demo-application and mydemo-app stay')
  expect(present('Built c++lib today', aliases)).toBe('Built Project C today')
  expect(present('nothing here', new Map())).toBe('nothing here')
  expect(present('a.b(c)', new Map([['a.b', 'X'], ['(c)', 'Y']]))).toBe('X(c)')
})

test('present: URLs become their labels', async () => {
  const aliases = new Map([['demo-app', 'Project A']])
  expect(present('See ' + gh('pull/17') + '.', aliases)).toBe('See PR #17.')
  // Any other host may name a person or a company: it goes whole.
  expect(present('Docs at https://demo-app.example.com/a?b=1', aliases)).toBe('Docs at a link')
  expect(present('https://example.com/x', aliases)).toBe('a link')
  // A markdown link keeps its text and a harmless target.
  expect(present('[the PR](' + gh('pull/17') + ') is up', aliases)).toBe('[the PR](#) is up')
})

test('present: paths, emails and handles', async () => {
  expect(present('Edited /Users/someone/work/demo-app/src/a.ts.', new Map([['demo-app', 'Project A']]))).toBe('Edited a path.')
  expect(present('In /home/someone/x and ~/notes/todo.md', new Map())).toBe('In a path and a path')
  expect(present('Win C:\\Users\\someone\\x and C:/Users/someone/y', new Map())).toBe('Win a path and a path')
  expect(present('Relative src/demo.ts stays, /work/demo stays', new Map())).toBe('Relative src/demo.ts stays, /work/demo stays')
  // A user name with a space in it goes whole when a folder follows it; system folders go too.
  expect(present('Saved /Users/some one/notes.md now', new Map())).toBe('Saved a path now')
  expect(present('Logs in /private/var/folders/x and /tmp/demo, /root/y', new Map())).toBe('Logs in a path and a path, a path')
  expect(present('Mail someone@example.com, please.', new Map())).toBe('Mail an email, please.')
  expect(present('Ask @someone and @other-person.', new Map())).toBe('Ask @someone and @someone.')
  expect(present('Ping @demo_user about it', new Map())).toBe('Ping @someone about it')
  expect(present('x@example.com is not a handle', new Map())).toBe('an email is not a handle')
  expect(present('', new Map())).toBe('')
})

// Five calls on 200 KB each; a quadratic pattern would take seconds to minutes.
const LIMIT = 500

test('every function runs in linear time on 200 KB adversarial input', async () => {
  const size = 200_000
  const pieces = ['*', '_', '[', '(', 'http://', '/', '@', ' ', '[a](', '**a', 'a_', '&gt;', '> ', '#', '.', 'a.', '~/', 'C:/', 'a@', '`', 'https://example.com/', '|-', '\n', '-\n', '> \n']
  const aliases = new Map([['demo-app', 'Project A'], ['demo', 'Project D']])
  const slow: string[] = []
  for (const p of pieces) {
    const input = p.repeat(Math.ceil(size / p.length)).slice(0, size)
    for (const s of [input, input + 'x', 'x' + input]) {
      const start = Date.now()
      plainText(s)
      excerpt(s)
      linksOf(s, 1000)
      shortTitle(s)
      present(s, aliases)
      const ms = Date.now() - start
      if (ms > LIMIT) slow.push(`${JSON.stringify(p)} took ${ms} ms`)
    }
  }
  expect(slow).toEqual([])
})
