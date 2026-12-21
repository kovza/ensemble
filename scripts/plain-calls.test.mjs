// The plugin directory reads the hooks module's use of `$` (the first hook
// parameter) and refuses anything but plain calls such as `$.clock.now()`,
// or `$` passed on by itself to a function declared at the top of the same
// file (or to `read` and `update` from 'claude-code'). This keeps the forms it
// refuses out of the code.
// It reads one line at a time and skips text inside strings, so keep `$`
// out of template strings and don't split a call that passes it across lines.
// Run: node --test scripts/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const hooks = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin', 'hooks')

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

/** The functions `$` may be passed to: `read` and `update`, and the file's own top-level functions. */
function receivers(text) {
  const names = new Set(['read', 'update'])
  for (const m of text.matchAll(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/gm)) names.add(m[1])
  return names
}

/**
 * `$` used by itself anywhere but as the first argument of a receiver
 * (`tick($)`, `read($, x)`, `withinMinute<T>($, w)`) or in a parameter list
 * (`async ($, e, next) =>`, `function f($: EngineInterface)`): passed to a
 * method or to a function from another file, put in an object, aliased.
 */
function passedAway(c, names) {
  for (const m of c.matchAll(/(?<![\w$.])\$(?![\w$])/g)) {
    const after = c.slice(m.index + 1)
    if (/^\s*(?:[.:]|=>)/.test(after)) continue // $.noun.method(...), a typed parameter, or `async $ =>`
    const before = c.slice(0, m.index)
    const call = before.match(/(function\s+|\.\s*)?([\w$]+)\s*(?:<[^()]*>)?\s*\(\s*$/)
    if (call && !call[1] && names.has(call[2])) continue // the first argument of a receiver
    // A parameter list: `($, e, next) =>`, `async ($) =>`, `function f($, x)`.
    const params = /^\s*(?:,[^()]*)?\)\s*(?:=>|\{)/.test(after)
    if (params && (call?.[1]?.startsWith('function') || /(?:^|[^\w$])(?:async\s*)?\(\s*$/.test(before))) continue
    return true
  }
  return false
}

/** The names that receive `$` or `on`: `read`, `update`, `register`, and the file's top-level functions taking `$`. */
function takers(text) {
  const names = new Set(['read', 'update', 'register'])
  for (const m of text.matchAll(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*(?:<[^>]*>)?\s*\(\s*\$/gm)) names.add(m[1])
  return names
}

/**
 * One of those names on a line other than as a call or a plain argument:
 * an object key (`read: ...`), a local name, a cast, `if (read)`. The
 * directory refuses the whole line.
 */
function namedAway(c, names) {
  for (const m of c.matchAll(/(?<![\w$.])([\w$]+)(?![\w$])/g)) {
    if (!names.has(m[1])) continue
    const before = c.slice(0, m.index)
    const after = c.slice(m.index + m[1].length)
    if (/^\s*(?:<[^()]*>)?\s*\(/.test(after)) continue // a call: read($, x), or its declaration
    const isArgument = (/[\w$)]\s*\(\s*$/.test(before) && !/\b(?:if|while|for|switch|return|typeof|await|void|catch)\s*\(\s*$/.test(before)) || /,\s*$/.test(before)
    if (isArgument && /^\s*[,)]/.test(after)) continue // a plain argument: f(read), f(x, read)
    if (/\bconst\s+$/.test(before) && m[1] === 'register') continue // export const register: Register =
    return true
  }
  return false
}

/**
 * Lines of an import or export from 'claude-code' other than `import { a, b }`
 * or `import type { X }` with no renaming: a namespace, a default, `as`, or a re-export.
 * Read whole statements, so one split across lines is caught too.
 */
function badImports(text) {
  const found = []
  for (const m of text.matchAll(/^[ \t]*(import|export)\b[^;'"]*?\bfrom\s*['"]claude-code['"]/gm)) {
    const isNamed = /^\s*import\s+(?:type\s+)?\{[^}]*\}\s*from/.test(m[0]) && !/\bas\b/.test(m[0].replace(/\bimport\s+type\b/, ''))
    if (!isNamed) found.push(text.slice(0, m.index).split('\n').length)
  }
  return found
}

export function notPlain(text) {
  const names = receivers(text)
  const named = takers(text)
  const found = badImports(text)
  let inImport = false
  text.split('\n').forEach((line, i) => {
    if (/^\s*\*/.test(line)) return // inside a block comment
    // Import and export statements are read whole, above.
    const bare = line.replace(/\/\/.*$/, '')
    if (inImport || /^\s*(?:import|export)\b[^=(]*?(?:\{|\*|\bfrom\b|['"][^'"]*['"]\s*;?\s*$)/.test(bare) && !/^\s*export\s+(?:const|let|function|async|type|class|default)\b/.test(bare)) {
      inImport = !/['"][^'"]*['"]\s*;?\s*$/.test(bare)
      return
    }
    const c = code(line)
    if (/\bimport\s*\(\s*['"]claude-code['"]\s*\)/.test(line.replace(/\/\/.*$/, ''))) return void found.push(i + 1)
    if (NOT_PLAIN.some(re => re.test(c)) || passedAway(c, names) || namedAway(c, named)) found.push(i + 1)
  })
  return found
}

test('the check catches each refused form and passes plain calls', () => {
  for (const bad of ['type $ = EngineInterface', 'async function f($: $) {', 'Parameters<$["tool"]["call"]>', '($ as any).clock', '$!.clock.now()', '$?.clock.now()', '($).clock.now()']) {
    assert.deepEqual(notPlain(bad), [1], bad)
  }
  const head = 'function tick($: EngineInterface) {}\nfunction syncBoard($: EngineInterface) {}\n'
  for (const good of ['await $.clock.now()', 'async function f($: EngineInterface) {', 'void tick($)', 'await syncBoard($).catch(() => undefined)', 'read($, board)', "return /^a$/.test(x)", "// ($.fs)"]) {
    assert.deepEqual(notPlain(head + good), [], good)
  }
})

test('the check catches $ passed to a function from another file or to a method', () => {
  const head = 'import { readFeed } from "./sources"\nasync function tick($: EngineInterface) {}\nconst near = async ($: EngineInterface) => 1\n'
  for (const bad of ['readFeed($, ids)', 'x.then(m => readFeed($))', 'other.tick($)', 'void tick($).then(() => cleanMessages($, m))', 'readFeed(x, $)', 'tick(x, $)', 'const io = $', 'return $', 'readFeed({ $ })', 'readFeed([$])', 'readFeed.bind(null, $)', 'near($)', 'readFeed<T>($, w)']) {
    assert.deepEqual(notPlain(head + bad), [4], bad)
  }
  for (const good of ['void tick($)', 'read($, board)', 'await update($, feed, f => f)', 'on("x", async ($, e, next) => next(e))', 'on("x", ($) => next(e))', 'readFeed(engineOf, $.clock)', 'function local($) {}', 'function local($, e) {}', 'await tick<number>($)', 'const n = $.clock.now()', 'on("x", async $ => next(e))']) {
    assert.deepEqual(notPlain(head + good), [], good)
  }
})

test('the check catches a name that takes $ used other than as a call, and claude-code imported other than by name', () => {
  const head = 'import { read, update } from "claude-code"\nasync function tick($: EngineInterface) {}\n'
  for (const bad of ['  read: (p: string) => $.fs.read(p),', 'const r = read', 'if (read) x()', 'const t = tick as unknown', 'list.map(tick).x ? tick : 0', 'x = { update }']) {
    assert.deepEqual(notPlain(head + bad), [3], bad)
  }
  for (const good of ['await read($, board)', 'void tick($)', 'quietly(update($, a, f))', 'readFile: (p: string) => $.fs.read(p),', 'const n = $.fs.read(p)', 'export const register: Register = (on, options) => {']) {
    assert.deepEqual(notPlain(head + good), [], good)
  }
  for (const bad of ['import * as cc from "claude-code"', 'import cc from "claude-code"', 'import cc, { read } from "claude-code"', 'type E = import("claude-code").EngineInterface', 'import { read as r } from "claude-code"', "export { read } from 'claude-code'", "export * from 'claude-code'"]) {
    assert.deepEqual(notPlain(bad), [1], bad)
  }
  assert.deepEqual(notPlain('import * as cc\n  from "claude-code"\nconst x = 1'), [1], 'a namespace import split across lines')
  assert.deepEqual(notPlain('import {\n  atom,\n  read,\n} from "claude-code"\nawait read($, a)'), [], 'a named import split across lines')
  assert.deepEqual(notPlain('import { x } from "./y" // a note\nconst r = read'), [2], 'code after an import with a comment is still read')
  for (const good of ['import { atom, read, update } from "claude-code"', "import type { EngineInterface } from 'claude-code'", 'import * as rules from "./board"']) {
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
