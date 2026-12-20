import { expect, test, type Page } from '@playwright/test'
import {
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_PATHNAMES,
  CLIENT_ERROR_SOURCES,
  buildClientErrorPayload,
  installClientErrorReporting,
  reportClientError,
  type ClientErrorKind,
  type ClientErrorPathname,
  type ClientErrorReport,
  type ClientErrorSource,
} from '../src/client-errors'
import { handleClientErrorRequest } from '../src/server/client-errors'

const FIXED_AT = '2026-01-02T03:04:05.000Z'
const STRUCTURED_FIELDS = ['at', 'kind', 'pathname', 'source']

type CapturedReport = {
  method: string
  body: Record<string, unknown>
  raw: string
}

async function captureClientErrorReports(page: Page): Promise<CapturedReport[]> {
  const reports: CapturedReport[] = []
  await page.route('**/api/client-errors', async (route) => {
    const request = route.request()
    const raw = request.postData() ?? ''
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(raw) as Record<string, unknown>
    } catch {
      body = {}
    }
    reports.push({ method: request.method(), body, raw })
    await route.fulfill({ status: 204 })
  })
  return reports
}

function buildPayload(error: unknown, pathname: string, source: ClientErrorSource = 'window-error'): ClientErrorReport {
  return buildClientErrorPayload({ error, pathname, source, at: FIXED_AT })
}

test.beforeEach(async ({ page }) => {
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('reports global errors and unhandled rejections as four structured fields', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/?email=user@example.com&token=secret-token#frag', { waitUntil: 'networkidle' })
  const userAgent = await page.evaluate(() => navigator.userAgent)

  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error(
        'Boom for user@example.com at /submit?email=user@example.com&token=secret-token#frag password=hunter2 cookie=session-cookie',
      )
    }, 0)
  })
  await expect.poll(() => reports.length).toBe(1)

  await page.evaluate(() => {
    void Promise.reject(new Error('Rejected for user@example.com token=secret-token password=hunter2'))
  })
  await expect.poll(() => reports.length).toBe(2)

  const [globalError, rejection] = reports
  expect(globalError.method).toBe('POST')
  expect(rejection.method).toBe('POST')
  expect(Object.keys(globalError.body).sort()).toEqual(STRUCTURED_FIELDS)
  expect(Object.keys(rejection.body).sort()).toEqual(STRUCTURED_FIELDS)
  expect(globalError.body.source).toBe('window-error')
  expect(rejection.body.source).toBe('unhandledrejection')
  expect(globalError.body.kind).toBe('Error')
  expect(rejection.body.kind).toBe('Error')
  expect(globalError.body.pathname).toBe('/')
  expect(rejection.body.pathname).toBe('/')

  for (const report of reports) {
    expect(typeof report.body.at).toBe('string')
    expect(new Date(report.body.at as string).toISOString()).toBe(report.body.at)
    for (const rawText of [
      'user@example.com',
      'secret-token',
      'hunter2',
      'session-cookie',
      'email=',
      'token=',
      'password=',
      'cookie=',
      'Boom for',
      'Rejected for',
      userAgent,
      'Mozilla/',
    ]) {
      expect(report.raw).not.toContain(rawText)
    }
  }
})

test('deduplicates reports by source, kind, and pathname and caps at three per page session', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/', { waitUntil: 'networkidle' })

  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'first', error: new TypeError('first') }))
    window.dispatchEvent(new ErrorEvent('error', { message: 'duplicate', error: new TypeError('duplicate') }))
  })
  await expect.poll(() => reports.length).toBe(1)

  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'error', error: new Error('error') }))
  })
  await expect.poll(() => reports.length).toBe(2)

  await page.evaluate(() => {
    void Promise.reject(new Error('rejection'))
  })
  await expect.poll(() => reports.length).toBe(3)

  await page.evaluate(() => {
    void Promise.reject(new TypeError('fourth'))
    window.dispatchEvent(new ErrorEvent('error', { message: 'fifth', error: new RangeError('fifth') }))
  })
  await page.waitForTimeout(250)
  expect(reports.length).toBe(3)
  expect(reports.map(({ body }) => `${body.source}:${body.kind}:${body.pathname}`)).toEqual([
    'window-error:TypeError:/',
    'window-error:Error:/',
    'unhandledrejection:Error:/',
  ])
})

test('leaves the page unaffected and does not recurse when reporting fails', async ({ page }) => {
  let requests = 0
  await page.route('**/api/client-errors', async (route) => {
    requests += 1
    await route.abort('failed')
  })

  await page.goto('/', { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'report failure test', error: new Error('report failure test') }),
    )
  })

  await expect.poll(() => requests).toBe(1)
  await page.waitForTimeout(250)
  expect(requests).toBe(1)
  await expect(page.getByRole('heading', { level: 1, name: /资源库/ })).toBeVisible()
})

test('reports errors caught by the shared route error boundary as route-error', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/', { waitUntil: 'networkidle' })
  await page.route('**/_serverFn/**', (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'Server failure' }),
  )

  await page.getByRole('banner').getByRole('link', { name: '提交站点' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect.poll(() => reports.length).toBe(1)

  const [report] = reports
  expect(Object.keys(report.body).sort()).toEqual(STRUCTURED_FIELDS)
  expect(report.body.source).toBe('route-error')
  expect(report.body.kind).toBe('Error')
  expect(report.body.pathname).toBe('/submit')
  expect(new Date(report.body.at as string).toISOString()).toBe(report.body.at)
  expect(report.raw).not.toContain('Server failure')
})

test('maps built-in error constructors to allowlisted kinds without trusting message or name', () => {
  const cases: Array<[unknown, ClientErrorKind]> = [
    [new Error('boom'), 'Error'],
    [new TypeError('boom'), 'TypeError'],
    [new RangeError('boom'), 'RangeError'],
    [new ReferenceError('boom'), 'ReferenceError'],
    [new SyntaxError('boom'), 'SyntaxError'],
    [new URIError('boom'), 'URIError'],
    [new EvalError('boom'), 'EvalError'],
    [new AggregateError([], 'boom'), 'AggregateError'],
    [new Error('spoofed'), 'Error'],
    [Object.assign(new Error('spoofed'), { name: 'TypeError' }), 'Error'],
    [Object.assign(new TypeError('spoofed'), { name: 'Error' }), 'TypeError'],
    [{ name: 'TypeError', message: 'spoofed' }, 'Unknown'],
    ['TypeError', 'Unknown'],
    [null, 'Unknown'],
    [undefined, 'Unknown'],
  ]
  for (const [error, expectedKind] of cases) {
    expect(buildPayload(error, '/')).toEqual({
      source: 'window-error',
      kind: expectedKind,
      pathname: '/',
      at: FIXED_AT,
    })
  }
  expect(cases.map(([, kind]) => kind).every((kind) => CLIENT_ERROR_KINDS.includes(kind))).toBe(true)
})

test('maps pathnames to the static route allowlist after stripping query and hash', () => {
  for (const pathname of CLIENT_ERROR_PATHNAMES) {
    expect(buildPayload(new Error('boom'), pathname).pathname).toBe(pathname)
  }

  const cases: Array<[string, ClientErrorPathname]> = [
    ['/login?email=user@example.com&token=secret-token#frag', '/login'],
    ['/submit#frag?email=user@example.com', '/submit'],
    ['/?email=user@example.com#frag', '/'],
    ['/unknown', '/unknown'],
    ['/unknown?token=secret-token', '/unknown'],
    ['/admin', '/unknown'],
    ['/login/', '/unknown'],
    ['//login', '/unknown'],
    ['/login/../submit', '/unknown'],
    ['/login/./submit', '/unknown'],
    ['/submit/%2e%2e/login', '/unknown'],
    ['/login%2f..%2fsubmit', '/unknown'],
    ['/login\\..\\submit', '/unknown'],
    ['login', '/unknown'],
    ['', '/unknown'],
  ]
  for (const [pathname, expectedPathname] of cases) {
    expect(buildPayload(new Error('boom'), pathname).pathname).toBe(expectedPathname)
  }
})

test('does not report or install listeners outside the browser', () => {
  expect(typeof window).toBe('undefined')
  const cleanup = installClientErrorReporting()
  expect(typeof cleanup).toBe('function')
  cleanup()
  expect(() => reportClientError(new Error('ssr'), 'window-error')).not.toThrow()
})

test('accepts only strict structured payloads and writes structured logs', async () => {
  const lines: string[] = []
  const log = (line: string) => {
    lines.push(line)
  }
  const validPayload: ClientErrorReport = {
    source: 'route-error',
    kind: 'TypeError',
    pathname: '/submit',
    at: FIXED_AT,
  }

  const accepted = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: JSON.stringify(validPayload) }),
    log,
  )
  expect(accepted.status).toBe(204)
  expect(lines).toHaveLength(1)
  expect(JSON.parse(lines[0])).toEqual({ event: 'client_error', ...validPayload })

  const builtPayload = buildClientErrorPayload({
    source: 'window-error',
    error: new TypeError('Failed for user@example.com password=hunter2 token=secret-token'),
    pathname: '/login?email=user@example.com&password=hunter2&token=secret-token#frag',
    at: FIXED_AT,
  })
  const acceptedBuilt = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: JSON.stringify(builtPayload) }),
    log,
  )
  expect(acceptedBuilt.status).toBe(204)
  expect(lines).toHaveLength(2)
  expect(JSON.parse(lines[1])).toEqual({ event: 'client_error', ...builtPayload })
  const loggedBuilt = JSON.stringify(JSON.parse(lines[1]))
  for (const sensitive of ['user@example.com', 'hunter2', 'secret-token', 'password=', 'token=', 'email=']) {
    expect(loggedBuilt).not.toContain(sensitive)
  }

  const invalidBodies: Array<[string, string]> = [
    ['malformed json', '{"source":'],
    ['empty object', '{}'],
    ['missing field', JSON.stringify({ source: 'window-error', kind: 'Error', pathname: '/' })],
    ['unknown message field', JSON.stringify({ ...validPayload, message: 'user@example.com password=hunter2' })],
    ['unknown userAgent field', JSON.stringify({ ...validPayload, userAgent: 'Mozilla/5.0' })],
    ['unknown extra field', JSON.stringify({ ...validPayload, extra: true })],
    ['unknown source', JSON.stringify({ ...validPayload, source: 'promise-error' })],
    ['unknown kind', JSON.stringify({ ...validPayload, kind: 'CustomError' })],
    ['non-whitelisted pathname', JSON.stringify({ ...validPayload, pathname: '/admin' })],
    ['pathname with query', JSON.stringify({ ...validPayload, pathname: '/login?token=secret-token' })],
    ['invalid timestamp', JSON.stringify({ ...validPayload, at: '2026-01-02 03:04:05' })],
    ['non-string source', JSON.stringify({ ...validPayload, source: null })],
    ['array payload', JSON.stringify([validPayload])],
    ['oversized body', `${JSON.stringify(validPayload)}${' '.repeat(2048)}`],
  ]
  for (const [label, body] of invalidBodies) {
    const response = await handleClientErrorRequest(
      new Request('http://localhost/api/client-errors', { method: 'POST', body }),
      log,
    )
    expect(response.status, label).toBe(400)
  }

  const encoder = new TextEncoder()
  const oversizedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify(validPayload)))
      controller.enqueue(encoder.encode(' '.repeat(2048)))
      controller.close()
    },
  })
  const streamedOversized = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', {
      method: 'POST',
      body: oversizedStream,
      duplex: 'half',
    } as RequestInit),
    log,
  )
  expect(streamedOversized.status).toBe(400)
  expect(lines).toHaveLength(2)
})

test('client error endpoint returns 204 for valid payloads and 400 for invalid requests', async ({ request }) => {
  const validPayload: ClientErrorReport = {
    source: 'unhandledrejection',
    kind: 'ReferenceError',
    pathname: '/register',
    at: FIXED_AT,
  }

  const accepted = await request.post('/api/client-errors', {
    data: JSON.stringify(validPayload),
    headers: { 'content-type': 'application/json' },
  })
  expect(accepted.status()).toBe(204)

  const invalidRequests = [
    { data: '{"source":', headers: { 'content-type': 'application/json' } },
    {
      data: JSON.stringify({ ...validPayload, message: 'user@example.com password=hunter2' }),
      headers: { 'content-type': 'application/json' },
    },
    {
      data: JSON.stringify({ ...validPayload, kind: 'CustomError' }),
      headers: { 'content-type': 'application/json' },
    },
    {
      data: JSON.stringify({ ...validPayload, pathname: '/moderation?token=secret-token' }),
      headers: { 'content-type': 'application/json' },
    },
    {
      data: `${JSON.stringify(validPayload)}${' '.repeat(2048)}`,
      headers: { 'content-type': 'application/json' },
    },
  ]
  for (const invalidRequest of invalidRequests) {
    const response = await request.post('/api/client-errors', invalidRequest)
    expect(response.status()).toBe(400)
  }
})

test('allows sources, kinds, and pathnames only from the documented enumerations', () => {
  expect([...CLIENT_ERROR_SOURCES]).toEqual(['window-error', 'unhandledrejection', 'route-error'])
  expect([...CLIENT_ERROR_KINDS]).toEqual([
    'Error',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'URIError',
    'EvalError',
    'AggregateError',
    'Unknown',
  ])
  expect([...CLIENT_ERROR_PATHNAMES]).toEqual([
    '/',
    '/login',
    '/register',
    '/submit',
    '/moderation',
    '/forgot-password',
    '/reset-password',
    '/unknown',
  ])
})
