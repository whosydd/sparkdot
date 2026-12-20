import { env } from 'cloudflare:workers'

export type EmailMessage = {
  to: string
  subject: string
  text: string
  html?: string
}

type EmailRuntimeEnv = {
  CATALOG_DB?: D1Database
  EMAIL_PROVIDER?: string
  EMAIL_API_KEY?: string
  EMAIL_FROM?: string
}

type EmailProvider = 'test' | 'resend'

type EmailAdapter = {
  deliver: (message: EmailMessage) => Promise<void>
}

const runtimeEnv = env as unknown as EmailRuntimeEnv
const isProductionBuild = import.meta.env.PROD

function resolveEmailProvider(): EmailProvider {
  const configured = runtimeEnv.EMAIL_PROVIDER?.trim().toLowerCase()
  const provider = configured || (isProductionBuild ? 'resend' : 'test')
  if (provider === 'test') {
    if (isProductionBuild) {
      throw new Error('EMAIL_PROVIDER=test is not allowed in production builds')
    }
    return 'test'
  }
  if (provider === 'resend') return 'resend'
  throw new Error(`Unsupported EMAIL_PROVIDER: ${provider}`)
}

async function deliverToOutbox(message: EmailMessage): Promise<void> {
  const db = runtimeEnv.CATALOG_DB
  if (!db) {
    throw new Error('The CATALOG_DB D1 binding is not configured')
  }
  await db
    .prepare(
      'INSERT INTO "email_outbox" ("id", "to", "subject", "text", "html", "createdAt") VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(
      crypto.randomUUID(),
      message.to,
      message.subject,
      message.text,
      message.html ?? null,
      new Date().toISOString(),
    )
    .run()
}

async function deliverWithResend(message: EmailMessage): Promise<void> {
  const apiKey = runtimeEnv.EMAIL_API_KEY?.trim()
  const from = runtimeEnv.EMAIL_FROM?.trim()
  if (!apiKey || !from) {
    throw new Error('EMAIL_API_KEY and EMAIL_FROM must be configured when EMAIL_PROVIDER=resend')
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    }),
  })

  if (!response.ok) {
    const details = await response.text().catch(() => '')
    throw new Error(
      `Resend email request failed with status ${response.status}${details ? `: ${details.slice(0, 200)}` : ''}`,
    )
  }
}

const adapters: Record<EmailProvider, EmailAdapter> = {
  test: { deliver: deliverToOutbox },
  resend: { deliver: deliverWithResend },
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  await adapters[resolveEmailProvider()].deliver(message)
}
