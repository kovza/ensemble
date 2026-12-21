// The plugin directory reads the hooks module's use of `$` (the first hook
// parameter) and refuses anything but plain calls such as `$.clock.now()`,
// or `$` passed on by itself. This keeps the forms it refuses out of the code.
// It reads one line at a time and skips text inside strings, so keep `$`
// out of template strings and don't split a use of it across lines.
// Run: node --test scripts/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const hooks = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks')

/** `$` written as a type, cast, indexed, wrapped, or followed by `!` or `?.`. */
const NOT_PLAIN = [
  /\btype\s+\$\s*=/, // an alias named $
  /\$\s*:\s*\$(?![\w$])/, // a parameter typed with that alias
  /\$\s*\[/, // $[...] or $['tool'] in a type
  /\(\s*\$\s+as\b/, // ($ as X)
  /\$\s*!/, // $!
  /\$\s*\?\./, // $?.
  /(?<![\w$])\(\s*\$\s*\)\s*\./, // ($).noun, but not f($).then
]

/** A line with comments, strings and regex literals taken out, roughly. */
function code(line) {
  return line
    .replace(/\/\/.*$/, '')
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")
    .replace(/\/(?:[^/\\\n]|\\.)+\/[gimsuy]*/g, '/re/')
}

export function notPlain(text) {
  const found = []
  text.split('\n').forEach((line, i) => {
    const c = code(line)
    if (/^\s*\*/.test(line)) return // inside a block comment
    if (NOT_PLAIN.some(re => re.test(c))) found.push(i + 1)
  })
  return found
}

test('the check catches each refused form and passes plain calls', () => {
  for (const bad of ['type $ = EngineInterface', 'async function f($: $) {', 'Parameters<$["tool"]["call"]>', '($ as any).clock', '$!.clock.now()', '$?.clock.now()', '($).clock.now()']) {
    assert.deepEqual(notPlain(bad), [1], bad)
  }
  for (const good of ['await $.clock.now()', 'async function f($: EngineInterface) {', 'void tick($)', 'await syncBoard($).catch(() => undefined)', 'read($, board)', "return /^a$/.test(x)", "// ($.fs)"]) {
    assert.deepEqual(notPlain(good), [], good)
  }
})

test('the code uses $ only in plain calls', () => {
  const files = readdirSync(hooks).filter(f => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith('.d.ts'))
  assert.ok(files.includes('register.tsx'))
  for (const f of files) {
    assert.deepEqual(notPlain(readFileSync(join(hooks, f), 'utf8')), [], `${f}: lines using $ in a way the plugin directory refuses`)
  }
})
