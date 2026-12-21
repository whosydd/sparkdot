import { expect, test } from '@playwright/test'
import { withSecurityHeaders } from '../src/server/security-headers'

const expectedHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'x-frame-options': 'DENY',
}

function readHeader(headers: Headers | Record<string, string>, name: string): string | null {
  return headers instanceof Headers ? headers.get(name) : (headers[name] ?? null)
}

function expectContentSecurityPolicy(headers: Headers | Record<string, string>, label: string, isProduction: boolean) {
  const value = readHeader(headers, 'content-security-policy')
  expect(value, `${label} content-security-policy`).toBeTruthy()
  const directives = new Map(
    (value ?? '')
      .split(';')
      .map((directive) => directive.trim())
      .filter(Boolean)
      .map((directive) => {
        const [name, ...sources] = directive.split(/\s+/)
        return [name, sources.join(' ')] as const
      }),
  )
  expect(directives.get('default-src'), `${label} default-src`).toBe("'self'")
  expect(directives.get('img-src'), `${label} img-src`).toBe("'self' data:")
  expect(directives.get('frame-src'), `${label} frame-src`).toBe('https:')
  expect(directives.get('frame-ancestors'), `${label} frame-ancestors`).toBe("'none'")
  expect(directives.get('connect-src'), `${label} connect-src`).toBe(isProduction ? "'self'" : "'self' ws: wss:")
  expect(value).not.toContain('thum.io')
}

function expectSecurityHeaders(headers: Headers | Record<string, string>, label: string, isProduction: boolean) {
  for (const [name, value] of Object.entries(expectedHeaders)) {
    expect(readHeader(headers, name), `${label} ${name}`).toBe(value)
  }
  expectContentSecurityPolicy(headers, label, isProduction)
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
})

test('adds the agreed security headers to page responses on local HTTP without HSTS', async ({ page, request }) => {
  const homeResponse = await page.goto('/', { waitUntil: 'networkidle' })
  if (!homeResponse) throw new Error('The homepage did not return a response')
  expectSecurityHeaders(homeResponse.headers(), 'GET /', false)
  await expect(page.getByRole('article')).toHaveCount(295)
  expect(homeResponse.headers()['strict-transport-security']).toBeUndefined()

  for (const path of [
    '/login',
    '/register',
    '/submit',
    '/moderation',
    '/missing-page',
    '/robots.txt',
    '/sitemap.xml',
  ]) {
    const response = await request.get(path)
    expectSecurityHeaders(response.headers(), `GET ${path}`, false)
    expect(response.headers()['strict-transport-security'], `GET ${path}`).toBeUndefined()
  }

  const redirect = await request.get('/submit', { maxRedirects: 0 })
  expect([301, 302, 303, 307, 308]).toContain(redirect.status())
  expectSecurityHeaders(redirect.headers(), 'GET /submit redirect', false)
})

test('enables HSTS only for production HTTPS responses', () => {
  const httpsRequest = new Request('https://sparkdot.example.com/')
  const httpRequest = new Request('http://127.0.0.1:3101/')

  const productionHttps = withSecurityHeaders(new Response('ok', { status: 200 }), httpsRequest, true)
  expect(productionHttps.status).toBe(200)
  expectSecurityHeaders(productionHttps.headers, 'production HTTPS', true)
  expect(productionHttps.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains')

  const localHttps = withSecurityHeaders(new Response('ok', { status: 200 }), httpsRequest, false)
  expectSecurityHeaders(localHttps.headers, 'local HTTPS', false)
  expect(localHttps.headers.get('strict-transport-security')).toBeNull()

  const productionHttp = withSecurityHeaders(new Response('ok', { status: 200 }), httpRequest, true)
  expectSecurityHeaders(productionHttp.headers, 'production HTTP', true)
  expect(productionHttp.headers.get('strict-transport-security')).toBeNull()
})

test('keeps styles, hydration, and the preview dialog working under the final CSP without third-party screenshot requests', async ({
  page,
}) => {
  await page.unroute('**/api/screenshots/**')
  const requestedUrls: string[] = []
  page.on('request', (request) => requestedUrls.push(request.url()))
  await page.addInitScript(() => {
    const violations: string[] = []
    Object.defineProperty(window, '__sparkdotCspViolations', { value: violations })
    window.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`)
    })
  })
  await page.route('**/api/screenshots/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
    }),
  )
  await page.route('https://realtimecolors.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Preview</title>' }),
  )

  await page.goto('/', { waitUntil: 'networkidle' })

  const cardStyles = await page
    .getByRole('article')
    .first()
    .evaluate((card) => {
      const style = getComputedStyle(card)
      return { borderRadius: style.borderRadius, backgroundColor: style.backgroundColor }
    })
  expect(cardStyles).toEqual({ borderRadius: '8px', backgroundColor: 'rgb(255, 255, 255)' })

  await page.getByRole('region', { name: '精选资源轮播' }).getByRole('button', { name: '下一个精选资源' }).click()
  const previewTrigger = page
    .getByRole('region', { name: '精选资源轮播' })
    .getByRole('button', { name: '点击查看 Realtime Colors 原始网站预览' })
  await previewTrigger.click()
  const dialog = page.getByRole('dialog', { name: 'Realtime Colors 原始网页预览' })
  await expect(dialog).toBeVisible()
  await expect
    .poll(() => page.frames().some((frame) => frame.url().startsWith('https://realtimecolors.com')))
    .toBe(true)

  expect(requestedUrls.filter((url) => url.includes('thum.io'))).toEqual([])
  expect(
    await page.evaluate(
      () => (window as unknown as { __sparkdotCspViolations?: string[] }).__sparkdotCspViolations ?? [],
    ),
  ).toEqual([])
})
