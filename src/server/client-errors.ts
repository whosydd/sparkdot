import {
  MAX_CLIENT_ERROR_MESSAGE_LENGTH,
  MAX_CLIENT_ERROR_USER_AGENT_LENGTH,
  normalizeClientErrorPathname,
  sanitizeClientErrorField,
  sanitizeClientErrorMessage,
  type ClientErrorReport,
} from '../client-errors'

const MAX_CLIENT_ERROR_BODY_BYTES = 2048
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/

function isIsoTimestamp(value: string): boolean {
  return isoTimestampPattern.test(value) && !Number.isNaN(Date.parse(value))
}

function isClientErrorReport(value: unknown): value is ClientErrorReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  if (
    typeof report.message !== 'string' ||
    typeof report.pathname !== 'string' ||
    typeof report.at !== 'string' ||
    typeof report.userAgent !== 'string'
  ) {
    return false
  }
  if (report.message.length > MAX_CLIENT_ERROR_MESSAGE_LENGTH) return false
  if (sanitizeClientErrorMessage(report.message) !== report.message) return false
  if (report.pathname !== normalizeClientErrorPathname(report.pathname)) return false
  if (!report.pathname.startsWith('/')) return false
  if (sanitizeClientErrorField(report.pathname) !== report.pathname) return false
  if (!isIsoTimestamp(report.at)) return false
  if (report.userAgent.length > MAX_CLIENT_ERROR_USER_AGENT_LENGTH) return false
  if (sanitizeClientErrorField(report.userAgent) !== report.userAgent) return false
  return true
}

function badRequest(): Response {
  return new Response(null, { status: 400 })
}

async function readBodyWithinLimit(request: Request): Promise<Uint8Array | null> {
  const reader = request.body?.getReader()
  if (!reader) return null

  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > MAX_CLIENT_ERROR_BODY_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } catch {
    return null
  }

  const body = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

export async function handleClientErrorRequest(
  request: Request,
  log: (line: string) => void = (line) => console.log(line),
): Promise<Response> {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    const length = Number(contentLength)
    if (!Number.isFinite(length) || length < 0 || length > MAX_CLIENT_ERROR_BODY_BYTES) return badRequest()
  }

  const body = await readBodyWithinLimit(request)
  if (!body || body.byteLength === 0) return badRequest()

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return badRequest()
  }
  if (!isClientErrorReport(payload)) return badRequest()

  log(
    JSON.stringify({
      event: 'client_error',
      message: payload.message,
      pathname: payload.pathname,
      at: payload.at,
      userAgent: payload.userAgent,
    }),
  )
  return new Response(null, { status: 204 })
}
