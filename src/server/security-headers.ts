const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Frame-Options': 'DENY',
} as const

// Inline scripts and styles are required by TanStack Start's SSR stream scripts and React's inline style attributes.
// Vite's dev HMR client also needs same-origin WebSockets; production keeps connect-src to 'self'.
function buildContentSecurityPolicy(isProduction: boolean): string {
  const connectSources = isProduction ? "'self'" : "'self' ws: wss:"
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    'frame-src https:',
    "frame-ancestors 'none'",
    `connect-src ${connectSources}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ')
}

export function withSecurityHeaders(response: Response, request: Request, isProduction: boolean): Response {
  const headers = new Headers(response.headers)
  headers.set('Content-Security-Policy', buildContentSecurityPolicy(isProduction))
  for (const [name, value] of Object.entries(baseSecurityHeaders)) {
    headers.set(name, value)
  }
  if (isProduction && new URL(request.url).protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
