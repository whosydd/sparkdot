const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Frame-Options': 'DENY',
} as const

const hstsHeader = {
  name: 'Strict-Transport-Security',
  value: 'max-age=31536000; includeSubDomains',
} as const

// The full Content-Security-Policy is intentionally left to #73, after the same-origin screenshot route exists.
export function withSecurityHeaders(response: Response, request: Request, isProduction: boolean): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(baseSecurityHeaders)) {
    headers.set(name, value)
  }
  if (isProduction && new URL(request.url).protocol === 'https:') {
    headers.set(hstsHeader.name, hstsHeader.value)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
