import { env } from 'cloudflare:workers'

declare const __SPARKDOT_DEV_PUBLIC_BASE_URL__: string

type SiteMetaEnv = {
  BETTER_AUTH_URL?: string
}

function normalizePublicBaseUrl(value: string | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path === '/' ? '' : path}`
  } catch {
    return null
  }
}

export function readPublicBaseUrl(): string | null {
  const runtimeEnv = env as unknown as SiteMetaEnv
  const localBaseUrl = import.meta.env.DEV ? __SPARKDOT_DEV_PUBLIC_BASE_URL__ : ''
  return normalizePublicBaseUrl(runtimeEnv.BETTER_AUTH_URL ?? localBaseUrl)
}
