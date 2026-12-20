import { redirect } from '@tanstack/react-router'

export type AuthRedirectSearch = {
  redirect?: string
}

export const PASSWORD_RESET_SUCCESS_VALUE = 'success' as const
export const PASSWORD_RESET_SUCCESS_PATH = `/login?reset=${PASSWORD_RESET_SUCCESS_VALUE}`

export function safeRedirectPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return undefined

  try {
    const url = new URL(value, 'http://sparkdot.local')
    if (url.origin !== 'http://sparkdot.local') return undefined
    if (url.pathname === '/login' || url.pathname === '/register') return undefined
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return undefined
  }
}

export function validateAuthRedirectSearch(search: Record<string, unknown>): AuthRedirectSearch {
  return {
    redirect: safeRedirectPath(search.redirect),
  }
}

export function ensureSignedOut(session: unknown, search: AuthRedirectSearch): void {
  if (session) {
    throw redirect({ href: search.redirect ?? '/' })
  }
}
