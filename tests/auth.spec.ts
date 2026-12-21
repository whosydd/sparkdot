import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { clearAccounts } from './helpers/local-d1'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const reviewerInitScript = join(projectRoot, 'scripts', 'init-reviewer.mjs')

function initReviewer(email: string, password?: string) {
  const stateDirectory = process.env.SPARKDOT_D1_STATE_DIR
  if (!stateDirectory) throw new Error('SPARKDOT_D1_STATE_DIR is not set for the isolated local D1 database')
  const env = { ...process.env }
  if (password === undefined) delete env.SPARKDOT_REVIEWER_PASSWORD
  else env.SPARKDOT_REVIEWER_PASSWORD = password
  return spawnSync(process.execPath, [reviewerInitScript, '--email', email, '--persist-to', stateDirectory], {
    cwd: projectRoot,
    encoding: 'utf8',
    env,
  })
}

test.beforeEach(async ({ page }) => {
  await clearAccounts()
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('keeps the public Catalog explore link visible in the mobile header', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/', { waitUntil: 'networkidle' })
  const banner = page.getByRole('banner')

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(banner.getByRole('link', { name: /探索资源库/ })).toBeVisible()
    await expect(banner.getByRole('link', { name: '登录' })).toBeVisible()
    await expect(banner.getByRole('link', { name: '注册' })).toBeVisible()

    const positions = await banner.locator('.brand, .header-jump, .header-auth').evaluateAll((elements) =>
      elements.map((element) => {
        const bounds = element.getBoundingClientRect()
        return { left: bounds.left, right: bounds.right }
      }),
    )
    const bannerBounds = await banner.boundingBox()
    expect(bannerBounds).not.toBeNull()
    expect(positions).toHaveLength(3)
    expect(
      positions.every(
        (position) =>
          position.left >= bannerBounds!.x - 1 && position.right <= bannerBounds!.x + bannerBounds!.width + 1,
      ),
    ).toBe(true)
    expect(positions.every((position, index) => index === 0 || position.left >= positions[index - 1].right - 1)).toBe(
      true,
    )
  }
})

test('visitor can browse the public Catalog without signing in', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })

  await expect(page.getByRole('article')).toHaveCount(295)
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: '注册' })).toBeVisible()

  await page.goto('/moderation', { waitUntil: 'networkidle' })
  await expect(page).toHaveURL(/\/login\?redirect=%2Fmoderation$/)
  await expect(page.getByText('请先登录后访问审核队列。')).toBeVisible()
})

test('visitor opening submit is guided to register, stays signed in after reload, and can sign out', async ({
  page,
}) => {
  await page.goto('/submit', { waitUntil: 'networkidle' })

  await expect(page).toHaveURL(/\/login\?redirect=%2Fsubmit$/)
  await expect(page.getByRole('heading', { name: '登录' })).toBeVisible()
  await expect(page.getByText('请先登录后提交站点。')).toBeVisible()

  await page.getByRole('link', { name: '注册新账号' }).click()
  await expect(page).toHaveURL(/\/register\?redirect=%2Fsubmit$/)
  await expect(page.getByRole('heading', { name: '注册' })).toBeVisible()

  await page.getByLabel('邮箱').fill('visitor@example.com')
  await page.getByLabel('密码').fill('sparkdot-pass-123')
  await page.getByRole('button', { name: '注册' }).click()

  await expect(page).toHaveURL(/\/submit$/)
  await expect(page.getByRole('heading', { name: '提交站点' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText('visitor@example.com')

  await page.reload({ waitUntil: 'networkidle' })
  await expect(page).toHaveURL(/\/submit$/)
  await expect(page.getByRole('heading', { name: '提交站点' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText('visitor@example.com')

  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('banner')).not.toContainText('visitor@example.com')
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toBeVisible()

  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.getByRole('banner')).not.toContainText('visitor@example.com')

  await page.goto('/submit', { waitUntil: 'networkidle' })
  await expect(page).toHaveURL(/\/login\?redirect=%2Fsubmit$/)
})

test('gives clear feedback for invalid registration and login without exposing auth internals', async ({ page }) => {
  await page.goto('/register', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '注册' })).toBeVisible()
  await page.getByLabel('邮箱').fill('member@example.com')
  await page.getByLabel('密码').fill('short')
  await page.getByRole('button', { name: '注册' }).click()

  const shortPasswordError = page.getByRole('alert')
  await expect(shortPasswordError).toContainText('密码至少需要 8 个字符')
  await expect(shortPasswordError).not.toContainText('short')

  await page.getByLabel('密码').fill('member-pass-123')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.waitForLoadState('networkidle')

  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toBeVisible()

  await page.goto('/register', { waitUntil: 'networkidle' })
  await page.getByLabel('邮箱').fill('member@example.com')
  await page.getByLabel('密码').fill('another-pass-123')
  await page.getByRole('button', { name: '注册' }).click()
  const duplicateError = page.getByRole('alert')
  await expect(duplicateError).toContainText('该邮箱已注册')
  await expect(duplicateError).not.toContainText('User already exists')

  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.getByLabel('邮箱').fill('member@example.com')
  await page.getByLabel('密码').fill('wrong-pass-123')
  await page.getByRole('button', { name: '登录' }).click()
  const loginError = page.getByRole('alert')
  await expect(loginError).toContainText('邮箱或密码不正确')
  await expect(loginError).not.toContainText('Invalid email or password')
  await expect(loginError).not.toContainText('wrong-pass-123')
})

test('regular user cannot open or self-promote into the moderation queue, and a maintainer can promote them', async ({
  page,
}) => {
  const email = 'attacker@example.com'
  await page.goto('/register', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '注册' })).toBeVisible()

  const signUpStatus = await page.evaluate(
    async ({ email }) => {
      const response = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Attacker',
          email,
          password: 'sparkdot-pass-123',
          role: 'reviewer',
        }),
      })
      return response.status
    },
    { email },
  )
  expect(signUpStatus).toBe(200)

  const updateRoleStatus = await page.evaluate(async () => {
    const response = await fetch('/api/auth/update-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Attacker', role: 'reviewer' }),
    })
    return response.status
  })
  expect([200, 400]).toContain(updateRoleStatus)

  await page.goto('/moderation', { waitUntil: 'networkidle' })
  await expect(page).toHaveURL(/\/moderation$/)
  await expect(page.getByRole('heading', { name: '没有审核权限' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '审核队列' })).toHaveCount(0)
  await expect(page.getByRole('banner').getByRole('link', { name: '审核队列' })).toHaveCount(0)

  const promote = initReviewer(email)
  expect(promote.status, promote.stderr).toBe(0)

  await page.goto('/moderation', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '审核队列' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: '审核队列' })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
})

test('maintainer can initialize a Reviewer account repeatedly and the Reviewer can open the moderation queue', async ({
  page,
}) => {
  const email = 'reviewer@example.com'
  const password = 'reviewer-pass-123'

  const firstRun = initReviewer(email, password)
  expect(firstRun.status, firstRun.stderr).toBe(0)
  expect(firstRun.stdout).toContain(email)
  expect(`${firstRun.stdout}${firstRun.stderr}`).not.toContain(password)

  const secondRun = initReviewer(email)
  expect(secondRun.status, secondRun.stderr).toBe(0)

  await page.goto('/login?redirect=%2Fmoderation', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '登录' })).toBeVisible()
  await page.getByLabel('邮箱').fill(email)
  await page.getByLabel('密码').fill(password)
  await page.getByRole('button', { name: '登录' }).click()

  await expect(page).toHaveURL(/\/moderation$/)
  await expect(page.getByRole('heading', { name: '审核队列' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText(email)
  await expect(page.getByRole('banner').getByRole('link', { name: '审核队列' })).toBeVisible()
})

test('updates the header from shared session state on sign out without reloading the page', async ({ page }) => {
  await page.goto('/register', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '注册' })).toBeVisible()
  await page.getByLabel('邮箱').fill('session-update@example.com')
  await page.getByLabel('密码').fill('sparkdot-pass-123')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('banner')).toContainText('session-update@example.com')

  await page.evaluate(() => {
    ;(window as Window & { __sparkdotSessionMarker?: string }).__sparkdotSessionMarker = 'kept'
  })
  await page.getByRole('button', { name: '退出登录' }).click()

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toBeVisible()
  expect(
    await page.evaluate(() => (window as Window & { __sparkdotSessionMarker?: string }).__sparkdotSessionMarker),
  ).toBe('kept')
})

test('shows feedback when sign out fails and allows retrying', async ({ page }) => {
  await page.goto('/register', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '注册' })).toBeVisible()
  await page.getByLabel('邮箱').fill('signout-retry@example.com')
  await page.getByLabel('密码').fill('sparkdot-pass-123')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.waitForLoadState('networkidle')

  await page.route('**/api/auth/sign-out', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Internal server error' }),
    }),
  )

  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByRole('alert')).toContainText('退出失败，请重试。')
  await expect(page.getByRole('banner')).toContainText('signout-retry@example.com')
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toHaveCount(0)

  await page.unroute('**/api/auth/sign-out')
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: '登录' })).toBeVisible()
  await expect(page.getByRole('banner')).not.toContainText('signout-retry@example.com')
})
