import { env } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { DEFAULT_USER_ROLE, resolveUserRole, type UserRole } from '../auth/roles'
import { sendEmail } from './email.server'
import { readPublicBaseUrl } from './site-meta.server'

type AuthRuntimeEnv = {
  CATALOG_DB?: D1Database
  BETTER_AUTH_SECRET?: string
  BETTER_AUTH_URL?: string
}

const runtimeEnv = env as unknown as AuthRuntimeEnv
const catalogDb = runtimeEnv.CATALOG_DB
const isProductionBuild = import.meta.env.PROD
const authSecret = runtimeEnv.BETTER_AUTH_SECRET

if (!catalogDb) {
  throw new Error('The CATALOG_DB D1 binding is not configured')
}

if (isProductionBuild && (!authSecret || authSecret.length < 32)) {
  throw new Error('BETTER_AUTH_SECRET must be configured with at least 32 characters for production builds')
}

export const auth = betterAuth({
  appName: 'SparkDot',
  database: catalogDb,
  ...(authSecret ? { secret: authSecret } : {}),
  ...(runtimeEnv.BETTER_AUTH_URL ? { baseURL: runtimeEnv.BETTER_AUTH_URL } : {}),
  emailAndPassword: {
    enabled: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, token }, request) => {
      try {
        const resetUrl = buildResetPasswordUrl(token, request)
        await sendEmail(buildResetPasswordEmail(user.email, resetUrl))
      } catch (error) {
        console.error('Failed to send password reset email', error)
      }
    },
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: DEFAULT_USER_ROLE,
        input: false,
      },
    },
  },
  rateLimit: {
    enabled: isProductionBuild,
  },
  advanced: {
    useSecureCookies: isProductionBuild,
    ipAddress: {
      ipAddressHeaders: ['cf-connecting-ip'],
    },
  },
  plugins: [tanstackStartCookies()],
})

export type DomainSession = {
  user: {
    id: string
    name: string
    email: string
    role: UserRole
  }
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function buildResetPasswordUrl(token: string, request?: Request): string {
  const baseUrl = readPublicBaseUrl() ?? (request ? new URL(request.url).origin : null)
  if (!baseUrl) {
    throw new Error('Could not determine the public base URL for the password reset link')
  }
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/reset-password`)
  url.searchParams.set('token', token)
  return url.toString()
}

function buildResetPasswordEmail(to: string, resetUrl: string) {
  const escapedUrl = escapeHtml(resetUrl)
  return {
    to,
    subject: '重置你的 SparkDot 密码',
    text: `请打开以下链接重置你的 SparkDot 密码（1 小时内有效）：\n${resetUrl}\n\n如果这不是你的操作，请忽略这封邮件。`,
    html: `<p>请打开以下链接重置你的 SparkDot 密码（1 小时内有效）：</p><p><a href="${escapedUrl}">${escapedUrl}</a></p><p>如果这不是你的操作，请忽略这封邮件。</p>`,
  }
}

const RESET_PASSWORD_TOKEN_PREFIX = 'reset-password:'

export async function isResetPasswordTokenValid(token: string): Promise<boolean> {
  if (!token) return false
  const db = runtimeEnv.CATALOG_DB
  if (!db) return false
  const row = await db
    .prepare('SELECT "expiresAt" FROM "verification" WHERE "identifier" = ? ORDER BY "createdAt" DESC LIMIT 1')
    .bind(`${RESET_PASSWORD_TOKEN_PREFIX}${token}`)
    .first<{ expiresAt: string | number }>()
  if (!row?.expiresAt) return false
  const expiresAt = new Date(row.expiresAt).getTime()
  return Number.isFinite(expiresAt) && expiresAt > Date.now()
}

export async function readAuthSession(headers: Headers): Promise<DomainSession | null> {
  const session = await auth.api.getSession({ headers })
  if (!session) return null

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      role: resolveUserRole(session.user.role),
    },
  }
}
