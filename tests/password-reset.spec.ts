import { expect, type Page, test } from '@playwright/test'
import { clearAccounts, runLocalD1Sql } from './helpers/local-d1'

type OutboxRow = {
  to: string
  subject: string
  text: string
  html: string | null
}

async function readOutbox(): Promise<OutboxRow[]> {
  return runLocalD1Sql<OutboxRow>('SELECT "to", "subject", "text", "html" FROM "email_outbox" ORDER BY "createdAt" ASC')
}

function extractResetLink(text: string): string {
  const match = text.match(/https?:\/\/[^\s"'<>]+/)
  if (!match) throw new Error(`No reset link found in email body: ${text}`)
  return match[0]
}

async function registerAccount(page: Page, email: string, password: string) {
  if (!page.url().startsWith('http')) {
    await page.goto('/login', { waitUntil: 'networkidle' })
  }
  const status = await page.evaluate(
    async ({ email, password }) => {
      const response = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Reset Member', email, password }),
      })
      return response.status
    },
    { email, password },
  )
  expect(status).toBe(200)
}

test.beforeEach(async ({ page }) => {
  await clearAccounts()
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('forgot password shows the same Chinese success prompt for known and unknown emails', async ({ page }) => {
  await registerAccount(page, 'reset-known@example.com', 'sparkdot-pass-123')

  await page.goto('/forgot-password', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '忘记密码' })).toBeVisible()

  await page.getByLabel('邮箱').fill('reset-missing@example.com')
  await page.getByRole('button', { name: '发送重置邮件' }).click()
  const missingNotice = page.getByRole('status')
  await expect(missingNotice).toContainText('如果该邮箱已注册')
  const missingText = await missingNotice.textContent()

  await page.getByLabel('邮箱').fill('reset-known@example.com')
  await page.getByRole('button', { name: '发送重置邮件' }).click()
  await expect(page.getByRole('status')).toHaveText(missingText ?? '')

  const outbox = await readOutbox()
  expect(outbox).toHaveLength(1)
  expect(outbox[0].to).toBe('reset-known@example.com')
  expect(outbox[0].text).toContain('/reset-password?token=')
  expect(outbox[0].html ?? '').toContain('/reset-password?token=')
})

test('forgot password keeps the same visible prompt when the outbox is unavailable', async ({ page }) => {
  await registerAccount(page, 'reset-failure@example.com', 'sparkdot-pass-123')

  await page.goto('/forgot-password', { waitUntil: 'networkidle' })
  await page.getByLabel('邮箱').fill('reset-failure@example.com')

  await runLocalD1Sql('ALTER TABLE "email_outbox" RENAME TO "email_outbox_unavailable"')
  try {
    await page.getByRole('button', { name: '发送重置邮件' }).click()
    await expect(page.getByRole('status')).toContainText('如果该邮箱已注册')
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally {
    await runLocalD1Sql('ALTER TABLE "email_outbox_unavailable" RENAME TO "email_outbox"')
  }
})

test('reset password invalidates old sessions, is single-use, and allows login with the new password', async ({
  browser,
  page,
}) => {
  const email = 'reset-flow@example.com'
  const oldPassword = 'sparkdot-old-pass-123'
  const newPassword = 'sparkdot-new-pass-456'
  await registerAccount(page, email, oldPassword)

  await page.goto('/submit', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '提交站点' })).toBeVisible()

  await page.goto('/forgot-password', { waitUntil: 'networkidle' })
  await page.getByLabel('邮箱').fill(email)
  await page.getByRole('button', { name: '发送重置邮件' }).click()
  await expect(page.getByRole('status')).toContainText('如果该邮箱已注册')

  const outbox = await readOutbox()
  expect(outbox).toHaveLength(1)
  const resetLink = extractResetLink(outbox[0].text)

  const resetContext = await browser.newContext({ baseURL: new URL(resetLink).origin })
  try {
    const resetPage = await resetContext.newPage()
    await resetPage.route('https://image.thum.io/**', (route) => route.abort())
    await resetPage.goto(resetLink, { waitUntil: 'networkidle' })
    await expect(resetPage.getByRole('heading', { name: '重置密码' })).toBeVisible()
    await resetPage.getByLabel('新密码').fill(newPassword)
    await resetPage.getByRole('button', { name: '重置密码' }).click()

    await expect(resetPage).toHaveURL(/\/login\?reset=success$/)
    await expect(resetPage.getByRole('status')).toContainText('密码已重置')

    await page.goto('/submit', { waitUntil: 'networkidle' })
    await expect(page).toHaveURL(/\/login\?redirect=%2Fsubmit$/)

    await resetPage.goto('/login', { waitUntil: 'networkidle' })
    await resetPage.getByLabel('邮箱').fill(email)
    await resetPage.getByLabel('密码').fill(oldPassword)
    await resetPage.getByRole('button', { name: '登录' }).click()
    await expect(resetPage.getByRole('alert')).toContainText('邮箱或密码不正确')

    await resetPage.getByLabel('密码').fill(newPassword)
    await resetPage.getByRole('button', { name: '登录' }).click()
    await expect(resetPage).toHaveURL(/\/$/)
    await expect(resetPage.getByRole('banner')).toContainText(email)

    await resetPage.goto(resetLink, { waitUntil: 'networkidle' })
    await expect(resetPage.getByRole('alert')).toContainText('重置链接无效或已过期')
  } finally {
    await resetContext.close()
  }
})

test('reset password explains invalid and expired tokens in Chinese', async ({ page }) => {
  await page.goto('/reset-password?token=not-a-real-token', { waitUntil: 'networkidle' })
  await expect(page.getByRole('alert')).toContainText('重置链接无效或已过期')

  await runLocalD1Sql(
    `INSERT INTO "verification" ("id", "identifier", "value", "expiresAt", "createdAt", "updatedAt")
     VALUES ('expired-reset-row', 'reset-password:expired-token', 'member-id', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z')`,
  )
  await page.goto('/reset-password?token=expired-token', { waitUntil: 'networkidle' })
  await expect(page.getByRole('alert')).toContainText('重置链接无效或已过期')
  await expect(page.getByRole('link', { name: '重新申请重置密码' })).toBeVisible()
})

test('password pages have distinct titles, descriptions and noindex robots metadata', async ({ page }) => {
  await page.goto('/forgot-password', { waitUntil: 'networkidle' })
  const forgotTitle = await page.title()
  const forgotDescription = await page.locator('meta[name="description"]').getAttribute('content')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')

  await page.goto('/reset-password?token=not-a-real-token', { waitUntil: 'networkidle' })
  const resetTitle = await page.title()
  const resetDescription = await page.locator('meta[name="description"]').getAttribute('content')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')

  expect(forgotTitle).toBe('忘记密码 — SparkDot')
  expect(resetTitle).toBe('重置密码 — SparkDot')
  expect(forgotTitle).not.toBe(resetTitle)
  expect(forgotDescription?.trim()).toBeTruthy()
  expect(resetDescription?.trim()).toBeTruthy()
  expect(forgotDescription).not.toBe(resetDescription)
})

test('login page links to the forgot password page', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.getByRole('link', { name: '忘记密码' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await expect(page.getByRole('heading', { name: '忘记密码' })).toBeVisible()
})
