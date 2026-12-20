import {
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_PATHNAMES,
  CLIENT_ERROR_SOURCES,
  type ClientErrorReport,
} from '../client-errors'

const MAX_CLIENT_ERROR_BODY_BYTES = 2048
const CLIENT_ERROR_FIELDS = ['source', 'kind', 'pathname', 'at'] as const
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/

function isIsoTimestamp(value: string): boolean {
  return isoTimestampPattern.test(value) && !Number.isNaN(Date.parse(value))
}

function isAllowedValue<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

function isClientErrorReport(value: unknown): value is ClientErrorReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  const keys = Object.keys(report)
  if (keys.length !== CLIENT_ERROR_FIELDS.length) return false
  if (!CLIENT_ERROR_FIELDS.every((field) => keys.includes(field))) return false
  if (!isAllowedValue(CLIENT_ERROR_SOURCES, report.source)) return false
  if (!isAllowedValue(CLIENT_ERROR_KINDS, report.kind)) return false
  if (!isAllowedValue(CLIENT_ERROR_PATHNAMES, report.pathname)) return false
  if (typeof report.at !== 'string' || !isIsoTimestamp(report.at)) return false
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
      source: payload.source,
      kind: payload.kind,
      pathname: payload.pathname,
      at: payload.at,
    }),
  )
  return new Response(null, { status: 204 })
}
