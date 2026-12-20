import { expect, test } from '@playwright/test'
import { withSecurityHeaders } from '../src/server/security-headers'

const expectedHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'x-frame-options': 'DENY',
}

function expectSecurityHeaders(headers: Record<string, string>, label: string) {
  expect(headers, label).toMatchObject(expectedHeaders)
}

test.beforeEach(async ({ page }) => {
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('adds the agreed security headers to page responses on local HTTP without HSTS', async ({ page, request }) => {
  const homeResponse = await page.goto('/', { waitUntil: 'networkidle' })
  if (!homeResponse) throw new Error('The homepage did not return a response')
  expectSecurityHeaders(homeResponse.headers(), 'GET /')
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
    expectSecurityHeaders(response.headers(), `GET ${path}`)
    expect(response.headers()['strict-transport-security'], `GET ${path}`).toBeUndefined()
  }

  const redirect = await request.get('/submit', { maxRedirects: 0 })
  expect([301, 302, 303, 307, 308]).toContain(redirect.status())
  expectSecurityHeaders(redirect.headers(), 'GET /submit redirect')
})

test('enables HSTS only for production HTTPS responses', () => {
  const httpsRequest = new Request('https://sparkdot.example.com/')
  const httpRequest = new Request('http://127.0.0.1:3101/')

  const productionHttps = withSecurityHeaders(new Response('ok', { status: 200 }), httpsRequest, true)
  expect(productionHttps.status).toBe(200)
  expect(productionHttps.headers.get('x-content-type-options')).toBe('nosniff')
  expect(productionHttps.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
  expect(productionHttps.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()')
  expect(productionHttps.headers.get('x-frame-options')).toBe('DENY')
  expect(productionHttps.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains')

  const localHttps = withSecurityHeaders(new Response('ok', { status: 200 }), httpsRequest, false)
  expect(localHttps.headers.get('strict-transport-security')).toBeNull()

  const productionHttp = withSecurityHeaders(new Response('ok', { status: 200 }), httpRequest, true)
  expect(productionHttp.headers.get('strict-transport-security')).toBeNull()
})
