export const CLIENT_ERROR_SOURCES = ['window-error', 'unhandledrejection', 'route-error'] as const
export const CLIENT_ERROR_KINDS = [
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'EvalError',
  'AggregateError',
  'Unknown',
] as const
export const CLIENT_ERROR_PATHNAMES = [
  '/',
  '/login',
  '/register',
  '/submit',
  '/moderation',
  '/forgot-password',
  '/reset-password',
  '/unknown',
] as const

export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number]
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number]
export type ClientErrorPathname = (typeof CLIENT_ERROR_PATHNAMES)[number]

export type ClientErrorReport = {
  source: ClientErrorSource
  kind: ClientErrorKind
  pathname: ClientErrorPathname
  at: string
}

type ClientErrorReportInput = {
  source: ClientErrorSource
  error: unknown
  pathname: string
  at?: string | Date
}

const UNKNOWN_PATHNAME: ClientErrorPathname = '/unknown'
const MAX_CLIENT_ERROR_REPORTS_PER_PAGE = 3

function getClientErrorKind(error: unknown): ClientErrorKind {
  if (!(error instanceof Error)) return 'Unknown'
  if (error instanceof AggregateError) return 'AggregateError'
  if (error instanceof TypeError) return 'TypeError'
  if (error instanceof RangeError) return 'RangeError'
  if (error instanceof ReferenceError) return 'ReferenceError'
  if (error instanceof SyntaxError) return 'SyntaxError'
  if (error instanceof URIError) return 'URIError'
  if (error instanceof EvalError) return 'EvalError'
  return 'Error'
}

function stripQueryAndHash(pathname: string): string {
  const fragmentIndex = pathname.search(/[?#]/)
  return fragmentIndex === -1 ? pathname : pathname.slice(0, fragmentIndex)
}

function hasSuspiciousPathSegment(pathname: string): boolean {
  if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('//')) return true
  return pathname.split('/').some((segment) => {
    if (!segment) return false
    if (segment === '.' || segment === '..') return true
    let decoded: string
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      return true
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return true
    for (const char of decoded) {
      const code = char.charCodeAt(0)
      if (code <= 0x1f || code === 0x7f) return true
    }
    return false
  })
}

function mapClientErrorPathname(pathname: string): ClientErrorPathname {
  const normalized = stripQueryAndHash(pathname)
  if (hasSuspiciousPathSegment(normalized)) return UNKNOWN_PATHNAME
  return (CLIENT_ERROR_PATHNAMES as readonly string[]).includes(normalized)
    ? (normalized as ClientErrorPathname)
    : UNKNOWN_PATHNAME
}

export function buildClientErrorPayload(input: ClientErrorReportInput): ClientErrorReport {
  const at = input.at instanceof Date ? input.at.toISOString() : (input.at ?? new Date().toISOString())

  return {
    source: input.source,
    kind: getClientErrorKind(input.error),
    pathname: mapClientErrorPathname(input.pathname),
    at,
  }
}

let reportedCount = 0
const reportedKeys = new Set<string>()

export function reportClientError(error: unknown, source: ClientErrorSource): void {
  if (typeof window === 'undefined') return

  try {
    const payload = buildClientErrorPayload({
      error,
      source,
      pathname: window.location.pathname,
      at: new Date(),
    })
    const key = `${payload.source}\n${payload.kind}\n${payload.pathname}`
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

let installed = false

export function installClientErrorReporting(): () => void {
  if (typeof window === 'undefined' || installed) return () => {}

  installed = true
  const onError = (event: ErrorEvent) => reportClientError(event.error, 'window-error')
  const onUnhandledRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason, 'unhandledrejection')

  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)

  return () => {
    installed = false
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}
