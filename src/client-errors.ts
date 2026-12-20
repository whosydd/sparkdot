export const MAX_CLIENT_ERROR_MESSAGE_LENGTH = 500
export const MAX_CLIENT_ERROR_USER_AGENT_LENGTH = 300
const MAX_CLIENT_ERROR_REPORTS_PER_PAGE = 3

function extractClientErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') return message
  }
  if (error === undefined || error === null) return ''
  try {
    return String(error)
  } catch {
    return ''
  }
}

export type ClientErrorReport = {
  message: string
  pathname: string
  at: string
  userAgent: string
}

type ClientErrorReportInput = {
  message: string
  pathname: string
  at?: string | Date
  userAgent: string
}

const redacted = '[redacted]'
const fragmentPattern = /[?#][^\s]*/g
const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const chineseStemSource = [
  '密码',
  '密碼',
  '口令',
  '令牌',
  '验证码',
  '驗證碼',
  '认证码',
  '認證碼',
  '密钥',
  '密鑰',
  '金钥',
  '金鑰',
  '私钥',
  '私鑰',
  '凭证',
  '憑證',
  '凭据',
  '憑據',
  '授权码',
  '授權碼',
  '安全码',
  '安全碼',
  '存取码',
  '存取碼',
  '备份码',
  '備份碼',
  '备份短语',
  '備份短語',
  '通行码',
  '通行碼',
  '登录码',
  '登錄碼',
  '登陆码',
  '登陸碼',
  '登入码',
  '登入碼',
  '解锁码',
  '解鎖碼',
  '访问码',
  '訪問碼',
  '助记词',
  '助記詞',
  '恢复码',
  '恢復碼',
  '恢复短语',
  '恢復短語',
  '种子码',
  '種子碼',
  '种子短语',
  '種子短語',
  '助记短语',
  '助記短語',
  '动态码',
  '動態碼',
  '会话',
  '會話',
].join('|')
const sensitiveStemSource = [
  'passwords?',
  'passphrase',
  'passcode',
  'passwd',
  'pass',
  'pswd',
  'psw',
  'pwd',
  'pw',
  'tokens?',
  'tok',
  'tkn',
  'secrets?',
  'keys?',
  'cookies?',
  'bearer',
  'authorization',
  'auth',
  'oauth',
  'jwt',
  'csrf',
  'xsrf',
  'mfa',
  '2fa',
  'hmac',
  'sig',
  'nonce',
  'credentials?',
  'creds?',
  'sessions?',
  'sess',
  'ses',
  'sid',
  'otp',
  'pin',
  'apikey',
  'refresh',
  'saml',
  'salt',
  'hash',
  'psk',
  'seed',
  'ticket',
  'assertion',
  'digest',
  'pepper',
  'access[_\\s.-]*(?:code|phrase)',
  'verification[_\\s.-]*(?:code|phrase)',
  'recover(?:y)?[_\\s.-]*(?:code|phrase)',
  'security[_\\s.-]*(?:code|phrase)',
  'backup[_\\s.-]*(?:code|phrase)',
  'unlock[_\\s.-]*(?:code|phrase)',
  'reset[_\\s.-]*(?:code|phrase)',
  'mnemonic',
  'plain[_\\s.-]*text',
  'entropy',
  'local[_\\s-]*storage',
  'session[_\\s-]*storage',
  chineseStemSource,
].join('|')
const sensitiveStemPattern = new RegExp(sensitiveStemSource, 'i')
const quotedValueSource = '(?:"[^"]*"|\'[^\']*\'|`[^`]*`|[^\\s,;]+(?:\\s+[^\\s,;]+)*)'
const labelSeparatorSource = String.raw`[\s:=：|,;，；、$!\.\-~+%*@/\\?#&^()\[\]{}<>！？]`
const credentialLabelPattern = new RegExp(
  String.raw`(?:\b[A-Za-z0-9_-]+[_\s-]*)?(?:${sensitiveStemSource})[^\s:=;,|$-]*${labelSeparatorSource}+${quotedValueSource}`,
  'gi',
)
const authSchemeStartSource = String.raw`(?<!\[)\b`
const fullwidthSchemePunctuationSource = '：！？；，。、'
const authSchemeSeparatorSource = String.raw`[\s:=：|>@_/~+%*(<$!.,;?&#^\x5c\-${fullwidthSchemePunctuationSource}]`
const schemeWordSeparatorSource = String.raw`(?:[\s:=|>@_/~+%*(){}'"\x60<$!.,;?&#^\x5c\-${fullwidthSchemePunctuationSource}]|\]|\[(?!redacted\]))`
const schemeWordBareValueStartSource = '[A-Za-z0-9]'
const schemeWordBareValueCharSource = String.raw`[^\s,;'"\x60]`
const authBareValueCharSource = String.raw`[A-Za-z0-9_.\-_/+=~]`
const authSchemeValueEndSource = String.raw`(?=$|[\s,;:!?)\]}>,%$@^&*'"\x60(<\[{])`
const authValueSource = String.raw`(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60|[^\s,;]+)`
const authSchemePattern = new RegExp(
  String.raw`${authSchemeStartSource}(?:Bearer|Basic|Digest|Negotiate|Token|OAuth|NTLM|HOBA|Mutual|Custom|ApiKey|DPoP|AWS4-HMAC-SHA256|SCRAM-SHA-\d+)${authSchemeSeparatorSource}+?${authValueSource}`,
  'gi',
)
const shortSchemeAuthSchemePattern = new RegExp(
  `${authSchemeStartSource}(?:(?=[A-Za-z0-9_-]*[sS][cC][hH][eE][mM][eE])[A-Za-z][A-Za-z0-9_-]*${schemeWordSeparatorSource}+?${schemeWordBareValueStartSource}${schemeWordBareValueCharSource}*|(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z][A-Za-z0-9_-]*${authSchemeSeparatorSource}+?[A-Za-z]${authBareValueCharSource}{5,})${authSchemeValueEndSource}`,
  'g',
)
const brandedAuthSchemePattern = new RegExp(
  String.raw`${authSchemeStartSource}(?:(?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*[A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z]{3,}[A-Za-z0-9]*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)\s+${authValueSource}`,
  'g',
)
const arbitraryAuthSchemePattern = new RegExp(
  String.raw`${authSchemeStartSource}[A-Za-z][A-Za-z0-9_-]*${authSchemeSeparatorSource}+?(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60|(?:[^\s,;]*(?:${sensitiveStemSource})[^\s,;]*)|(?=[A-Za-z0-9_.+\-]*\d)(?![A-Za-z0-9_.+\-]*\d+\.\d+)[A-Za-z0-9_.+\-]{4,}|[A-Za-z]${authBareValueCharSource}{6,})${authSchemeValueEndSource}`,
  'gi',
)
const mixedCaseAuthSchemePattern = new RegExp(
  String.raw`${authSchemeStartSource}[A-Za-z][A-Za-z0-9_-]*${authSchemeSeparatorSource}+?(?=[^\s,;]*[a-z])(?=[^\s,;]*[A-Z][^\s,;]*[A-Z])[^\s,;]+`,
  'g',
)
const titleCaseAuthSchemePattern = new RegExp(
  String.raw`${authSchemeStartSource}[A-Z][A-Za-z0-9_-]{4,}${authSchemeSeparatorSource}+?(?:[A-Za-z]${authBareValueCharSource}{6,}(?!${authBareValueCharSource})|(?:[a-z]{2,}\s+)+[a-z]{2,}(?=\s|$))`,
  'g',
)
const assignmentPattern = /\b[A-Za-z][A-Za-z0-9_.%-]*\s*=\s*[^\s,;]+/g

function normalizeSensitiveToken(token: string): string {
  return token
    .toLowerCase()
    .replaceAll('0', 'o')
    .replaceAll('1', 'i')
    .replaceAll('2', 'z')
    .replaceAll('3', 'e')
    .replaceAll('4', 'a')
    .replaceAll('5', 's')
    .replaceAll('6', 'g')
    .replaceAll('7', 't')
    .replaceAll('8', 'b')
    .replaceAll('9', 'g')
    .replaceAll('@', 'a')
    .replaceAll('$', 's')
    .replaceAll('€', 'e')
    .replaceAll('£', 'l')
    .replaceAll('!', 'i')
    .replace(/[-_./:\\~]/g, '')
}

function hasSensitiveStem(token: string): boolean {
  return sensitiveStemPattern.test(token) || sensitiveStemPattern.test(normalizeSensitiveToken(token))
}

function redactSensitiveTokens(value: string): string {
  return value.replace(/[^\s,;]+/g, (token) => (token === redacted || !hasSensitiveStem(token) ? token : redacted))
}

function sanitizeClientErrorField(value: string): string {
  return redactSensitiveTokens(
    value
      .replace(credentialLabelPattern, redacted)
      .replace(fragmentPattern, redacted)
      .replace(emailPattern, redacted)
      .replace(authSchemePattern, redacted)
      .replace(brandedAuthSchemePattern, redacted)
      .replace(titleCaseAuthSchemePattern, redacted)
      .replace(mixedCaseAuthSchemePattern, redacted)
      .replace(shortSchemeAuthSchemePattern, redacted)
      .replace(arbitraryAuthSchemePattern, redacted)
      .replace(assignmentPattern, redacted),
  ).slice(0, MAX_CLIENT_ERROR_MESSAGE_LENGTH)
}

export function sanitizeClientErrorMessage(message: string): string {
  return sanitizeClientErrorField(message)
}

function normalizeClientErrorPathname(pathname: string): string {
  return pathname.split(/[?#]/, 1)[0] || '/'
}

export function sanitizeClientErrorPathname(pathname: string): string {
  return sanitizeClientErrorField(normalizeClientErrorPathname(pathname))
}

export function sanitizeClientErrorUserAgent(userAgent: string): string {
  return sanitizeClientErrorMessage(userAgent).slice(0, MAX_CLIENT_ERROR_USER_AGENT_LENGTH)
}

export function buildClientErrorPayload(input: ClientErrorReportInput): ClientErrorReport {
  const at = input.at instanceof Date ? input.at.toISOString() : (input.at ?? new Date().toISOString())

  return {
    message: sanitizeClientErrorMessage(input.message),
    pathname: sanitizeClientErrorPathname(input.pathname),
    at,
    userAgent: sanitizeClientErrorUserAgent(input.userAgent),
  }
}

export function reportClientError(error: unknown): void {
  if (typeof window === 'undefined') return

  try {
    const message = extractClientErrorMessage(error)
    if (!message.trim()) return

    const payload = buildClientErrorPayload({
      message,
      pathname: window.location.pathname,
      at: new Date(),
      userAgent: navigator.userAgent,
    })
    const key = `${payload.message}\n${payload.pathname}`
    if (reportedKeys.has(key) || reportedCount >= MAX_CLIENT_ERROR_REPORTS_PER_PAGE) return
    reportedKeys.add(key)
    reportedCount += 1

    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Reporting failures must stay silent and never recurse into error reporting.
  }
}

let reportedCount = 0
const reportedKeys = new Set<string>()

let installed = false

export function installClientErrorReporting(): () => void {
  if (typeof window === 'undefined' || installed) return () => {}

  installed = true
  const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message)
  const onUnhandledRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason)

  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)

  return () => {
    installed = false
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}
