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
  '密钥',
  '密鑰',
  '私钥',
  '私鑰',
  '凭证',
  '憑證',
  '凭据',
  '憑據',
  '授权码',
  '授權碼',
  '助记词',
  '助記詞',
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
  'accesscode',
  'verificationcode',
  'local[_\\s-]*storage',
  'session[_\\s-]*storage',
  chineseStemSource,
].join('|')
const sensitiveStemPattern = new RegExp(sensitiveStemSource, 'i')
const quotedValueSource = '(?:"[^"]*"|\'[^\']*\'|`[^`]*`|[^\\s,;]+(?:\\s+[^\\s,;]+)*)'
const sensitiveKeyPattern = new RegExp(
  String.raw`\b(?:[A-Za-z0-9_-]+[_\s-]*)?(?:${sensitiveStemSource})[^\s:=;,|-]*(?:\s*(?:(?:[:=]|={1,2}>|-+>)\s*)+|\s*[;,|-]+\s*|\s+(?:(?:(?:is|was|are|were)\s+(?:equal|set)\s+to|(?:equals?|equal)\s+to|is|was|are|were|equals?)\s+)?)` +
    quotedValueSource,
  'gi',
)
const authSchemePattern =
  /\b(?:Bearer|Basic|Digest|Negotiate|Token|OAuth|NTLM|HOBA|Mutual|Custom|ApiKey|DPoP|AWS4-HMAC-SHA256|SCRAM-SHA-\d+)\s+(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/gi
const brandedAuthSchemePattern =
  /\b(?:(?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*[A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z]{3,}[A-Za-z0-9]*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)\s+(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/g
const arbitraryAuthSchemePattern =
  /\b[A-Za-z][A-Za-z0-9_-]*[\s:=|>@_\x2f~+%*(<-]+(?:(?:"[^"]*"|'[^']*'|`[^`]*`)|(?:[^\s,;]*(?:secret|token|tkn|pass|key|cookie|cred|session|auth|jwt|otp|pin|nonce|sig|refresh|2fa|saml|salt|hash|psk|seed|ticket|assertion|digest|pepper|accesscode|verificationcode)[^\s,;]*)|(?=[^\s,;]*\d)(?![^\s,;]*\d+\.\d+)[^\s,;]+|[A-Za-z][A-Za-z0-9_.-]{6,}(?=\s|$))/gi
const mixedCaseAuthSchemePattern =
  /\b[A-Za-z][A-Za-z0-9_-]*[\s:=|>@_\x2f~+%*(<-]+(?=[^\s,;]*[a-z])(?=[^\s,;]*[A-Z][^\s,;]*[A-Z])[^\s,;]+/g
const titleCaseAuthSchemePattern =
  /\b[A-Z][A-Za-z0-9_-]{4,}[\s:=|>@_\x2f~+%*(<-]+(?:[A-Za-z][A-Za-z0-9_.-]{6,}(?![\w.-])|(?:[a-z]{2,}\s+)+[a-z]{2,}(?=\s|$))/g
const chineseSensitiveLabelPattern = new RegExp(
  `(?:${chineseStemSource})['"\\x60\\]\\)}】》]*[\\s:：=,;]*(?:是[\\s:：=,;]*)?(?:"[^"]*"|'[^']*'|\\x60[^\\x60]*\\x60|[^\\s,;]+(?:\\s+[^\\s,;]+)*)`,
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

function sanitizeClientErrorValue(value: string): string {
  return redactSensitiveTokens(
    value
      .replace(sensitiveKeyPattern, redacted)
      .replace(chineseSensitiveLabelPattern, redacted)
      .replace(fragmentPattern, redacted)
      .replace(emailPattern, redacted)
      .replace(authSchemePattern, redacted)
      .replace(brandedAuthSchemePattern, redacted)
      .replace(titleCaseAuthSchemePattern, redacted)
      .replace(arbitraryAuthSchemePattern, redacted)
      .replace(mixedCaseAuthSchemePattern, redacted)
      .replace(assignmentPattern, redacted),
  ).slice(0, MAX_CLIENT_ERROR_MESSAGE_LENGTH)
}

export function sanitizeClientErrorMessage(message: string): string {
  return sanitizeClientErrorValue(message)
}

export function normalizeClientErrorPathname(pathname: string): string {
  return pathname.split(/[?#]/, 1)[0] || '/'
}

export function buildClientErrorPayload(input: ClientErrorReportInput): ClientErrorReport {
  const at = input.at instanceof Date ? input.at.toISOString() : (input.at ?? new Date().toISOString())

  return {
    message: sanitizeClientErrorMessage(input.message),
    pathname: sanitizeClientErrorMessage(normalizeClientErrorPathname(input.pathname)),
    at,
    userAgent: sanitizeClientErrorMessage(input.userAgent).slice(0, MAX_CLIENT_ERROR_USER_AGENT_LENGTH),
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
