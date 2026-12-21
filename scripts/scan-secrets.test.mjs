// Tests for the secret scan. Run: node --test scripts/*.test.mjs
// Fake secrets are built from pieces so this file itself passes the scan.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findSecrets, isCredentialFile, redact, MASK } from '../plugin/hooks/secrets.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const scanner = join(here, 'scan-secrets.mjs')
const FAKE_KEY = 'sk' + '-ant-' + 'api03-' + 'x'.repeat(40)
const FAKE_GH = 'gh' + 'p_' + 'A'.repeat(36)

function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ensemble-scan-'))
  execFileSync('git', ['init', '-q', dir])
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
const scan = (dir, ...extra) => spawnSync('node', [scanner, `--root=${dir}`, ...extra], { encoding: 'utf8' })

test('a planted key fails the scan, and the key is not printed', () => {
  const dir = repo({ 'a.ts': `const k = "${FAKE_KEY}"\n` })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /a\.ts:1: looks like a anthropic-key/)
  assert.doesNotMatch(r.stderr + r.stdout, new RegExp(FAKE_KEY))
})

test('a staged secret fails the pre-commit scan', () => {
  const dir = repo({ 'b.md': `token ${FAKE_GH}\n` })
  execFileSync('git', ['-C', dir, 'add', '.'])
  const r = scan(dir, '--staged')
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
})

test('a credential file fails by its name alone', () => {
  const dir = repo({ '.credentials.json': '{}', '.env': 'X=1' })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /\.credentials\.json/)
  assert.match(r.stderr, /\.env/)
})

test('clean files pass', () => {
  const dir = repo({ 'c.ts': 'export const answer = 42\n' })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0)
})

test('a real home folder fails the scan, without printing its name; made-up ones pass', () => {
  const who = 'jo' + 'rdan'
  const dir = repo({
    'a.md': `see /Users/${who}/work\n`,
    'b.ts': `const p = 'C:\\\\Users\\\\${who}\\\\x'\n`,
    'c.ts': "const ok = ['/home/someone/.claude', '/Users/someone/x', 'C:\\\\Users\\\\someone']\n",
  })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /a\.md:1: names a home folder/)
  assert.match(r.stderr, /b\.ts:1: names a home folder/)
  assert.doesNotMatch(r.stderr, /c\.ts/)
  assert.doesNotMatch(r.stderr + r.stdout, new RegExp(who))
})

test('this repo passes its own scan', () => {
  const r = scan(join(here, '..'))
  assert.equal(r.status, 0, r.stderr)
})

test('the shared patterns find and mask', () => {
  assert.equal(findSecrets(`x ${FAKE_KEY} y`).length > 0, true)
  assert.equal(redact(`x ${FAKE_KEY} y`), `x ${MASK} y`)
  assert.equal(isCredentialFile('/home/me/.claude/.credentials.json'), true)
  assert.equal(isCredentialFile('sessions/123.json'), false)
  assert.equal(isCredentialFile('hooks/secrets.mjs'), false)
})

test('a secret inside a binary or UTF-16 file is still found', () => {
  const dir = repo({})
  writeFileSync(join(dir, 'bin.dat'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(FAKE_GH)]))
  writeFileSync(join(dir, 'wide.txt'), Buffer.from(`k=${FAKE_KEY}`, 'utf16le'))
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /bin\.dat/)
  assert.match(r.stderr, /wide\.txt/)
})

test('outside a git repo the scan walks the folder quietly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensemble-scan-'))
  writeFileSync(join(dir, 'a.txt'), 'nothing here\n')
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0)
  assert.doesNotMatch(r.stderr, /fatal/)
})

test('the allow marker never hides a known key shape', () => {
  const dir = repo({ 'd.ts': `const k = "${FAKE_KEY}" // scan-secrets: allow\n` })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
})

test('a commit message with a secret fails, without printing it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensemble-msg-'))
  const file = join(dir, 'COMMIT_EDITMSG')
  writeFileSync(file, `Add the client\n\nkey ${FAKE_GH}\n`)
  const bad = spawnSync('node', [scanner, `--message=${file}`], { encoding: 'utf8' })
  writeFileSync(file, 'Add the client\n')
  const good = spawnSync('node', [scanner, `--message=${file}`], { encoding: 'utf8' })
  rmSync(dir, { recursive: true, force: true })
  assert.equal(bad.status, 1)
  assert.doesNotMatch(bad.stderr + bad.stdout, new RegExp(FAKE_GH))
  assert.equal(good.status, 0)
})

test('a file whose name holds a secret fails, and the name is not printed', () => {
  const dir = repo({ [`${FAKE_GH}.txt`]: 'hello\n' })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.doesNotMatch(r.stderr + r.stdout, new RegExp(FAKE_GH))
})

test('more credential files are known by name', () => {
  for (const name of ['.envrc', '.pgpass', 'kubeconfig', 'service-account-prod.json', 'release.keystore', 'prod.tfvars', 'terraform.tfstate']) {
    assert.equal(isCredentialFile(name), true, name)
  }
  assert.equal(isCredentialFile('register.tsx'), false)
})

test('the allow marker does allow a loose kind on its own line', () => {
  const line = 'pass' + 'word = example1234567 // scan-secrets: allow\n'
  const dir = repo({ 'e.md': line })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
})

test('a file the scan cannot read fails it', { skip: process.getuid?.() === 0 }, () => {
  const dir = repo({ 'f.txt': 'hello\n' })
  chmodSync(join(dir, 'f.txt'), 0o000)
  const r = scan(dir)
  chmodSync(join(dir, 'f.txt'), 0o644)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /f\.txt: could not be read/)
})

test('a folder named like a secret fails, and is not printed', () => {
  const dir = repo({})
  mkdirSync(join(dir, FAKE_GH))
  writeFileSync(join(dir, FAKE_GH, 'readme.md'), 'hello\n')
  writeFileSync(join(dir, FAKE_GH, '.env'), 'X=1\n')
  writeFileSync(join(dir, FAKE_GH, 'notes.md'), 'pass' + 'word = hunter2hunter2\n')
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.doesNotMatch(r.stderr + r.stdout, new RegExp(FAKE_GH))
})

test('the allow marker allows each loose kind, one line at a time', () => {
  const dir = repo({
    'g.md': [
      'DB_PASS' + 'WORD=example-only-123 # scan-secrets: allow',
      'Server=x;Pass' + 'word=Example123; scan-secrets: allow',
      'postgres:' + '//user:example123' + '@localhost/db scan-secrets: allow',
    ].join('\n') + '\n',
  })
  const r = scan(dir)
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
})
