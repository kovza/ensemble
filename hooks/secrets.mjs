// What a secret looks like, in one place. Used three ways:
//   - the mod masks it in any text it shows (redact),
//   - the mod refuses to read a file whose name says it holds credentials,
//   - scripts/scan-secrets.mjs refuses a commit that holds either.
// Plain JavaScript so both the mod and Node (the scanner) can import it.
// The patterns are built from pieces so this file holds no token-like text.

export const MASK = '[redacted]'

/**
 * Known key and token shapes. Each `re` is global and runs in linear time: no
 * two unbounded runs of the same characters sit side by side, and a key starts
 * only where a run of key characters starts (`START`), never at each `-` inside
 * one, so a long run is scanned once, not once per dash. A pattern with a
 * `keep` group masks only what follows it (the value, not the name).
 */
const START = '(?<![A-Za-z0-9_-])'

/**
 * A name that ends in a secret word, after any prefix and before a short tail:
 * `DB_PASSWORD`, `accessToken`, `x-api-key`, `SECRET_KEY`, `secret_key_base`,
 * `GITHUB_TOKEN_V2`, `password1`, `passwordHash`, `tokens`. A name that goes on
 * to name something else (`tokenUrl`, `secretName`, `password_reset_path`) is not one.
 */
const SECRET_WORD =
  '(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{0,40}?' +
  '(?:(?:sec' + 'ret|private|signing|encryption|master)[_-]?key(?:[_-]?base)?' +
  '|(?:pass' + 'word|passwd|sec' + 'ret|tok' + 'en|api[_-]?key|access[_-]?key|session[_-]?key|client[_-]?sec' + 'ret)' +
  '(?:s|\\d{1,3}|[_-]?v\\d{1,3}|[_-]?(?:hash|value|id))?)'
/** That name, then `:` or `=`, maybe quoted: `"password": `, `API_KEY = `. */
const SECRET_NAME = SECRET_WORD + '[ \\t]{0,4}["\']?[ \\t]{0,4}[:=][ \\t]{0,4}'
/**
 * A value that is a reference, a path or a link, not a secret: `${X}`, `$X`,
 * `process.env.X`, `./a`, `../a`, `~/a`, `/a/b`, `#{x}`, `# note`. A value that
 * only starts with `/` or `#` (base64 can) is still a value.
 */
const NOT_A_VALUE = '(?!https?:|process\\.env\\b|\\$\\{|\\$[A-Za-z_]|\\.{1,2}/|~/|/[\\w.-]+/|#\\{|#\\s)'

export const SECRET_PATTERNS = [
  { name: 'anthropic-key', re: new RegExp(START + 'sk' + '-ant-[A-Za-z0-9_-]{16,}', 'g') },
  { name: 'sk-style-key', re: new RegExp(START + 'sk' + '-(?:proj-)?(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]{20,}', 'g') },
  { name: 'stripe-key', re: new RegExp(START + '[sr]k' + '_(?:live|test)_[A-Za-z0-9]{16,}', 'g') },
  { name: 'github-token', re: new RegExp(START + '(?:gh' + '[pousr]_[A-Za-z0-9]{20,}|github' + '_pat_[A-Za-z0-9_]{20,})', 'g') },
  {
    // GitLab, npm, Hugging Face, Slack app and Google OAuth tokens.
    name: 'service-token',
    re: new RegExp(
      START + '(?:gl' + 'pat-[A-Za-z0-9_-]{20,}|np' + 'm_[A-Za-z0-9]{36,}|h' + 'f_[A-Za-z0-9]{30,}|xa' + 'pp-[A-Za-z0-9-]{20,}|ya' + '29\\.[A-Za-z0-9_-]{20,})',
      'g',
    ),
  },
  { name: 'slack-token', re: new RegExp(START + 'xo' + 'x[abposr]-[A-Za-z0-9-]{10,}', 'g') },
  { name: 'slack-webhook', re: new RegExp('(?<keep>hooks\\.sl' + 'ack\\.com/services/)[A-Za-z0-9/]{20,}', 'g') },
  { name: 'aws-access-key-id', re: new RegExp('\\b(?:AK' + 'IA|AS' + 'IA)[0-9A-Z]{16}\\b', 'g') },
  { name: 'google-api-key', re: new RegExp(START + 'AI' + 'za[0-9A-Za-z_-]{35}', 'g') },
  { name: 'jwt', re: new RegExp(START + 'ey' + 'J[A-Za-z0-9_-]{8,}\\.ey' + 'J[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}', 'g') },
  {
    // PEM and PGP (`... PRIVATE KEY BLOCK-----`) keys, to their end or the end of the text.
    name: 'private-key',
    re: new RegExp(
      '-----BEGIN [A-Z0-9 ]{0,40}PRIV' + 'ATE KEY(?: BLOCK)?-----[\\s\\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIV' + 'ATE KEY(?: BLOCK)?-----|$)',
      'g',
    ),
  },
  { name: 'bearer-token', re: new RegExp('(?<keep>\\bBear' + 'er\\s{1,4})(?=[A-Za-z0-9._~+/=-]*\\d)[A-Za-z0-9._~+/=-]{20,}', 'g') },
  // A whole base64 word only, so a path in prose after the word "Basic" is kept.
  { name: 'basic-auth', re: new RegExp('(?<keep>\\bBas' + 'ic\\s{1,4})(?=[A-Za-z0-9+/]*\\d)[A-Za-z0-9+/]{16,}={0,2}(?![A-Za-z0-9+/=_-])', 'g') },
  {
    // A password in a URL (scheme, `://`, user, `:`, password, `@`, host), the user maybe empty.
    name: 'url-credentials',
    re: new RegExp('(?<keep>(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,20}://[^\\s:/@]{0,64}:)[^\\s/@]{1,128}(?=@)', 'g'),
  },
  {
    // Connection strings: a password or account key after `=`, up to `;`.
    name: 'connection-secret',
    re: new RegExp('(?<keep>(?<=^|;)[ \\t]{0,4}(?:pass' + 'word|pwd|account' + 'key|shared' + 'accesskey)=)' + NOT_A_VALUE + '[^;\\s"\']{4,}(?=;|$|\\s)', 'gim'),
  },
  {
    // An env line (maybe after `export`) naming a secret: the value up to the space, symbols too.
    name: 'env-secret',
    re: new RegExp('(?<keep>^[ \\t]{0,8}(?:export[ \\t]{1,4})?' + SECRET_WORD + '=)' + NOT_A_VALUE + '(?!["\'])\\S{8,}', 'gim'),
  },
  {
    // `password = abc123...`, `API_KEY: ...`: the value must hold a letter and a digit, and must
    // not be a call, a time (`token_expiry: 2026-12-17T10:00:00Z`), a path or a reference. Any
    // length: a start needs `:` or `=`, which no value holds, so values never overlap.
    name: 'secret-assignment',
    re: new RegExp(
      '(?<keep>' + SECRET_NAME + '["\']?)' + NOT_A_VALUE +
        '(?=[A-Za-z0-9+/._~-]*\\d)(?=[A-Za-z0-9+/._~-]*[A-Za-z])[A-Za-z0-9+/._~-]{12,}(?![A-Za-z0-9+/._~(:-])',
      'gi',
    ),
  },
  {
    // A quoted value of 8 or more after such a name is masked whatever it holds, symbols too.
    name: 'quoted-secret',
    re: new RegExp('(?<keep>' + SECRET_NAME + '(?<q>["\']))' + NOT_A_VALUE + '[^"\'\\s]{8,200}(?=\\k<q>)', 'gi'),
  },
]

/** File names that hold credentials. The mod never reads one; the repo never holds one. */
export function isCredentialFile(name) {
  const base = String(name).split(/[\\/]/).pop() ?? ''
  return (
    base === '.env' || base.startsWith('.env.') || base === '.envrc' ||
    /\.(key|pem|p12|p8|pfx|ppk|ovpn|jks|keystore|keychain|keychain-db|tfvars|tfstate)$/i.test(base) ||
    /^(kubeconfig|\.?pgpass|\.?htpasswd)$/i.test(base) ||
    /^service[-_]?account.*\.json$/i.test(base) ||
    /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?(\.pub)?$/.test(base) ||
    /credential/i.test(base) ||
    /^\.?(netrc|npmrc|pypirc)$/i.test(base) ||
    /^\.?(secrets?|tokens?|oauth[\w.-]*|auth)\.(json|ya?ml|toml|txt)$/i.test(base)
  )
}

/** Every secret found in `text`: the pattern's name and where it starts. */
export function findSecrets(text) {
  const found = []
  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0
    for (const m of String(text).matchAll(re)) found.push({ name, index: m.index ?? 0 })
  }
  return found
}

/** `text` with every secret replaced by MASK. */
export function redact(text) {
  let out = String(text)
  for (const { re } of SECRET_PATTERNS) {
    out = out.replace(re, (...args) => {
      const groups = args.at(-1)
      return (typeof groups === 'object' && groups?.keep ? groups.keep : '') + MASK
    })
  }
  return out
}
