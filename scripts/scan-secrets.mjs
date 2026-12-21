#!/usr/bin/env node
// Secret scan for this repo. Fails when a file looks like it holds a key,
// token or password, is a credential file by name, or names a real home folder. It prints the file,
// line and kind of secret, never the secret itself.
//
//   node scripts/scan-secrets.mjs            every file git tracks or would add
//   node scripts/scan-secrets.mjs --staged   what is staged (the pre-commit hook)
//   node scripts/scan-secrets.mjs --message=<file>   a commit message (the commit-msg hook)
//   --root=<dir>                             scan another folder (tests)
//
// File names are scanned as well as contents. A proven false positive of the
// loose kinds (a `password = ...` assignment, a Bearer or Basic value, a URL) can be allowed by
// putting `scan-secrets: allow` on its line; a known key shape never can.
// Binary and UTF-16 files are scanned too. A file that cannot be read fails.
import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { findSecrets, isCredentialFile, redact } from '../plugin/hooks/secrets.mjs'

const ALLOW = 'scan-secrets: allow'
/** The kinds a line may allow; known key shapes are never allowed. */
const ALLOWABLE = new Set(['secret-assignment', 'quoted-secret', 'env-secret', 'connection-secret', 'bearer-token', 'basic-auth', 'url-credentials'])
const SKIP_DIRS = new Set(['.git', 'node_modules', 'types-engine'])
const args = process.argv.slice(2)
const isStaged = args.includes('--staged')
const root = args.find(a => a.startsWith('--root='))?.slice('--root='.length) ?? process.cwd()
const message = args.find(a => a.startsWith('--message='))?.slice('--message='.length)

const run = (encoding, a) =>
  execFileSync('git', ['-C', root, ...a], { encoding, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const git = (...a) => run('utf8', a)
const gitBytes = (...a) => run('buffer', a)
const isRepo = (() => { try { return git('rev-parse', '--is-inside-work-tree').trim() === 'true' } catch { return false } })()

/** Every file outside a git repo, minus folders that are not source. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = lstatSync(path) // a link is not followed
    if (stat.isSymbolicLink()) out.push(relative(root, path))
    else if (stat.isDirectory()) {
      if (!SKIP_DIRS.has(name) && !path.endsWith(join('.claude-plugin', 'types'))) walk(path, out)
    } else out.push(relative(root, path))
  }
  return out
}

/** Where `text` holds a secret: `where:line: looks like a <kind>`, never the secret. */
function secretsIn(where, text) {
  const lines = text.split('\n')
  const out = []
  for (const { name, index } of findSecrets(text)) {
    const line = text.slice(0, index).split('\n').length
    if (ALLOWABLE.has(name) && lines[line - 1]?.includes(ALLOW)) continue
    out.push(`${where}:${line}: looks like a ${name}`)
  }
  return out
}

// A home folder names its owner: only these made-up ones may appear (in tests and docs).
const HOME = /(?:\/(?:Users|home)\/|\b[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))([A-Za-z0-9._-]{1,64})/g
const MADE_UP_HOMES = new Set(['someone', 'user', 'demo', 'example', 'name', 'me', 'you'])

/** Where `text` names a real person's home folder: `where:line: names a home folder`, never the name. */
function homesIn(where, text) {
  const out = []
  for (const m of text.matchAll(HOME)) {
    if (MADE_UP_HOMES.has(m[1].toLowerCase())) continue
    out.push(`${where}:${text.slice(0, m.index).split('\n').length}: names a home folder; use a made-up one such as /home/someone`)
  }
  return out
}

/** Byte for byte (latin1) with NULs dropped, so binary and UTF-16 text are read as well; every pattern is ASCII. */
const textOf = bytes => bytes.toString('latin1').replace(/\0/g, '')

if (message !== undefined) {
  let problems
  try {
    const text = textOf(readFileSync(message))
    problems = [...secretsIn('commit message', text), ...homesIn('commit message', text)]
  } catch {
    problems = ['commit message: could not be read']
  }
  if (problems.length > 0) {
    console.error(`Secret scan: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  console.log('Secret scan: commit message, nothing found.')
  process.exit(0)
}

const files = isRepo
  ? (isStaged
      ? git('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z')
      : git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
    ).split('\0').filter(Boolean)
  : walk(root)

const problems = []
for (const file of files) {
  // Every message names the path masked: a secret in a folder or file name is never printed.
  const shown = redact(file)
  if (isCredentialFile(file)) {
    problems.push(`${shown}: a credential file; it never belongs in this repo`)
    continue
  }
  for (const { name } of findSecrets(file)) problems.push(`${shown}: its path looks like a ${name}`)
  let bytes
  try {
    bytes = isStaged ? gitBytes('show', `:${file}`) : lstatSync(join(root, file)).isSymbolicLink() ? null : readFileSync(join(root, file))
  } catch (error) {
    // A tracked file deleted from the folder is gone, not hidden; anything else fails closed.
    if (!isStaged && error?.code === 'ENOENT') continue
    problems.push(`${shown}: could not be read, so it could not be scanned`)
    continue
  }
  if (!bytes) continue
  const text = textOf(bytes)
  problems.push(...secretsIn(shown, text), ...homesIn(shown, text))
}

if (problems.length > 0) {
  console.error(`Secret scan: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log(`Secret scan: ${files.length} file(s), nothing found.`)
