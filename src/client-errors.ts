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
const authSchemePattern = /\b(?:Bearer|Basic|Digest|Negotiate|Token|OAuth|NTLM)\s+[^\s,;]+/gi
const sensitiveKeyPattern =
  /\b(?:[A-Za-z0-9_-]+[_\s-]*)?(?:passwords?|passwd|passphrase|passcode|pass|pwd|tokens?|secrets?|keys?|cookies?|authorization|auth|oauth|jwt|credentials?|sessions?|localstorage|sessionstorage)[A-Za-z0-9_.-]*(?:[_\s-]*(?:id|values?|hash(?:es)?|name|tokens?|secrets?|keys?|cookies?))?[^\w\s:=]*(?:\s*(?:=>|->|:=|[:=])\s*|\s+(?:(?:(?:is|was|are|were)\s+(?:equal|set)\s+to|(?:equals?|equal)\s+to|is|was|are|were|equals?)\s+))(?:(?:Bearer|Basic|Digest|Negotiate|Token|OAuth|NTLM|HOBA|Mutual|AWS4-HMAC-SHA256|SCRAM-SHA-\d+)\s+)?(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/gi
const assignmentPattern = /\b[A-Za-z][A-Za-z0-9_.%-]*\s*=\s*[^\s,;]+/g

export function sanitizeClientErrorMessage(message: string): string {
  return message
    .replace(fragmentPattern, redacted)
    .replace(emailPattern, redacted)
    .replace(sensitiveKeyPattern, redacted)
    .replace(authSchemePattern, redacted)
    .replace(assignmentPattern, redacted)
    .slice(0, MAX_CLIENT_ERROR_MESSAGE_LENGTH)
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
