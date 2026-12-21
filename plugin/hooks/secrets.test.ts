import { expect, test } from 'claude-code/testing'
import { MASK, redact } from './secrets.mjs'
import { readable } from './sources'

// Made-up secrets, built from pieces so the repo's secret scan passes this file.
const madeUpApiToken = 'sk' + '-ant-' + 'api03-' + 'q'.repeat(40)
const madeUpPem = '-----BEGIN ' + 'PRIV' + 'ATE KEY-----\nabc\n-----END ' + 'PRIV' + 'ATE KEY-----'
const ROOT = '/home/someone/.claude'

test('the reader opens only live-session files and transcripts', async () => {
  expect(readable(ROOT, `${ROOT}/sessions/123.json`)).toBe(`${ROOT}/sessions/123.json`)
  expect(readable(ROOT, `${ROOT}/projects/-work-app/abc.jsonl`)).toBe(`${ROOT}/projects/-work-app/abc.jsonl`)
  for (const path of [
    `${ROOT}/.credentials.json`,
    `${ROOT}/sessions/123.abc.key`,
    `${ROOT}/sessions/../.credentials.json`,
    `${ROOT}/settings.json`,
    `${ROOT}/projects/x/sub/agent.jsonl`,
    '/etc/passwd',
  ]) {
    expect(() => readable(ROOT, path)).toThrow()
  }
})

test('secrets in session text are masked before they are shown', async () => {
  expect(redact(`use ${madeUpApiToken} here`)).toBe(`use ${MASK} here`)
  expect(redact(`key:\n${madeUpPem}\n`)).toBe(`key:\n${MASK}\n`)
  expect(redact('pass' + 'word = hunter2hunter2')).toBe('pass' + `word = ${MASK}`)
  expect(redact('nothing secret here')).toBe('nothing secret here')
  // Ordinary code and prose keep their words.
  expect(redact('const tok' + 'en = getAuthorizationHeader(req)')).toBe('const tok' + 'en = getAuthorizationHeader(req)')
  expect(redact('Basic authentication-is-configured-here')).toBe('Basic authentication-is-configured-here')
})

test('long values are masked; times and plain numbers are not', async () => {
  const long = 'a1'.repeat(150)
  expect(redact('api' + `_key = "${long}"`)).toBe('api' + `_key = "${MASK}"`)
  expect(redact('tok' + 'en_expiry: 2026-12-17T10:00:00Z')).toBe('tok' + 'en_expiry: 2026-12-17T10:00:00Z')
  expect(redact('tok' + 'ens_used=123456789012')).toBe('tok' + 'ens_used=123456789012')
})

test('masking stays fast on long hostile text', async () => {
  // Runs that once made a pattern re-scan the rest of the text at every dash.
  for (const unit of [
    's' + 'k-', '-ey' + 'J', 'xo' + 'xb-', 'tok' + 'en=', '_tok' + 'en="', 'Bear' + 'er ', 'Bas' + 'ic\t', 'ab://c:', 'a://:',
    's' + 'k_live_', 'Pass' + 'word=', 'export ', '\nA_TOK' + 'EN=x', 'a1-', 'a'.repeat(39) + '_',
  ]) {
    const text = unit.repeat(Math.ceil(500_000 / unit.length))
    const started = Date.now()
    redact(text)
    expect(Date.now() - started).toBeLessThan(1000)
  }
})

test('prefixed names, quoted values, URL passwords, Basic auth, PGP and Stripe keys are masked', async () => {
  const PASS = 'PASS' + 'WORD'
  expect(redact(`DB_${PASS}=s3cretValue1234`)).toBe(`DB_${PASS}=${MASK}`)
  const awsName = ['AWS', 'SEC' + 'RET', 'ACCESS', 'K' + 'EY'].join('_')
  expect(redact(awsName + '=wJalr' + 'XUtnFEMI7MDENG')).toBe(`${awsName}=${MASK}`)
  expect(redact('"pass' + 'word": "Sup3r!Secret#2024"')).toBe('"pass' + `word": "${MASK}"`)
  const URL_HEAD = 'postgres:' + '//user:'
  expect(redact(URL_HEAD + 'hunter2xx' + '@db:5432/app')).toBe(URL_HEAD + MASK + '@db:5432/app')
  expect(redact('Authorization: Bas' + 'ic dXNlcjpwYXNzd29yZDEy')).toBe(`Authorization: Bas` + `ic ${MASK}`)
  expect(redact('k = s' + 'k_live_' + 'a1B2c3D4e5F6g7H8i9J0')).toBe(`k = ${MASK}`)
  const pgp = '-----BEGIN PGP ' + 'PRIV' + 'ATE KEY BLOCK-----\nabc\n-----END PGP ' + 'PRIV' + 'ATE KEY BLOCK-----'
  expect(redact(`key:\n${pgp}\n`)).toBe(`key:\n${MASK}\n`)
  // Kept: types, short placeholders, links without a password.
  expect(redact('type Props = { tok' + 'en: string }')).toBe('type Props = { tok' + 'en: string }')
  const link = 'see https:' + '//example' + '.com/a:b@c'
  expect(redact(link)).toBe(link)
})

test('env lines, camelCase names and connection strings are masked; config that only names a secret is kept', async () => {
  const PASS = 'PASS' + 'WORD'
  expect(redact(`DB_${PASS}=Sup3r!Secret#2024`)).toBe(`DB_${PASS}=${MASK}`)
  expect(redact('accessTok' + 'en: "a1b2c3d4e5f6g7"')).toBe('accessTok' + `en: "${MASK}"`)
  expect(redact('Server=x;Pass' + 'word=MyPass123;')).toBe('Server=x;Pass' + `word=${MASK};`)
  for (const kept of [
    '"tok' + 'enUrl": "https:' + '//oauth2.example' + '.com/token"',
    'secretName: "my-app-secrets"',
    "const tokenType: 'refresh_token'",
    'password_reset_path = "/account/password/reset"',
    'const tok' + 'en = process.env.API_TOKEN_V2;',
    'Bas' + 'ic 2fa/backups/recovery-codes/2024',
  ]) expect(redact(kept)).toBe(kept)
})

test('secret-key names, name tails and values that start like a path are masked', async () => {
  const SEC = 'SEC' + 'RET'
  const KEY = 'K' + 'EY'
  const cases: [name: string, value: string, end?: string][] = [
    [`${SEC}_${KEY}=`, 'Xk9mQ2vL8pR4tW7z'],
    [`JWT_${SEC}_${KEY}=`, 'Xk9mQ2vL8pR4tW7z'],
    ['sec' + 'retKey: "', 'Xk9mQ2vL8pR4tW7z', '"'],
    ['sec' + 'ret_key_base: ', 'Xk9mQ2vL8pR4tW7z'],
    ['GITHUB_TOK' + 'EN_V2=', 'Xk9mQ2vL8pR4tW7z'],
    ['pass' + 'word1=', 'Xk9mQ2vL8pR4tW7z'],
    ['aws_sec' + 'ret_access_key=', '/Q7rT2xVb9LmN4pKs'],
    ['"pass' + 'word": "', '#Q7rT2xVb9LmN4pKs', '"'],
  ]
  for (const [name, value, end = ''] of cases) expect(redact(name + value + end)).toBe(name + MASK + end)
})

test('GitLab, npm and Slack webhook secrets, and a URL password with no user, are masked', async () => {
  expect(redact('t = gl' + 'pat-' + 'a1'.repeat(10))).toBe(`t = ${MASK}`)
  expect(redact('t = np' + 'm_' + 'a1'.repeat(20))).toBe(`t = ${MASK}`)
  // A chat webhook address, put together from its parts.
  const hook = ['https:', '', ['hooks', 'sla' + 'ck', 'com'].join('.'), 'services', ''].join('/')
  expect(redact(hook + 'T000/B000/' + 'x1'.repeat(12))).toBe(hook + MASK)
  const head = 'redis:' + '//:'
  expect(redact(head + 'Sup3rSecretPw1' + '@cache:6379')).toBe(head + MASK + '@cache:6379')
})

test('references and paths after a secret name are kept', async () => {
  for (const kept of [
    'DB_PASS' + 'WORD=$' + '{DB_PASS' + 'WORD}',
    'GITHUB_TOK' + 'EN=$' + 'GITHUB_TOK' + 'EN',
    'pass' + 'word=process.env.DB_PASS',
    'pwd=/home/user/work/proj1',
    'pass' + 'word_file: ./secrets/db.txt',
  ]) expect(redact(kept)).toBe(kept)
})
