import { env } from 'cloudflare:workers'

type SiteMetaEnv = {
  BETTER_AUTH_URL?: string
}

export function normalizePublicBaseUrl(value: string | undefined): string | null {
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
  const viteEnv = import.meta.env as ImportMetaEnv & { readonly BETTER_AUTH_URL?: string }
  const localBaseUrl = import.meta.env.DEV ? viteEnv.BETTER_AUTH_URL : undefined
  return normalizePublicBaseUrl(runtimeEnv.BETTER_AUTH_URL ?? localBaseUrl)
}
