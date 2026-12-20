export const MAX_CLIENT_ERROR_BODY_BYTES = 2048

export type ClientErrorReportPayload = {
  message: string
  pathname: string
  at: string
  userAgent: string
}

function isClientErrorReport(value: unknown): value is ClientErrorReportPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  return (
    typeof report.message === 'string' &&
    typeof report.pathname === 'string' &&
    typeof report.at === 'string' &&
    typeof report.userAgent === 'string'
  )
}

function badRequest(): Response {
  return new Response(null, { status: 400 })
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

  let body: ArrayBuffer
  try {
    body = await request.arrayBuffer()
  } catch {
    return badRequest()
  }
  if (body.byteLength === 0 || body.byteLength > MAX_CLIENT_ERROR_BODY_BYTES) return badRequest()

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
