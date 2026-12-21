import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
})

test('shows a Chinese 404 page with site chrome and a Catalog return link', async ({ page }) => {
  const warnings: string[] = []
  const pageErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))

  const response = await page.goto('/no-such-page', { waitUntil: 'networkidle' })

  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1, name: '页面不存在' })).toBeVisible()
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expect(page.getByText('Not Found', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '返回资源库' })).toBeVisible()
  expect(warnings).toEqual([])
  expect(pageErrors).toEqual([])

  await page.getByRole('link', { name: '返回资源库' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: /资源库/ })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(295)
})

test('shows the shared Chinese error boundary when the root route fails to load', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  await page.route('**/_serverFn/**', (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'Server failure' }),
  )

  await page.getByRole('banner').getByRole('link', { name: '提交站点' }).click()
  await expect(page).toHaveURL(/\/submit$/)

  const errorPanel = page.getByRole('alert')
  await expect(errorPanel).toBeVisible()
  await expect(errorPanel.getByRole('heading', { name: '页面暂时无法加载' })).toBeVisible()
  await expect(errorPanel).toContainText('页面遇到了意外问题')
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expect(errorPanel.getByRole('button', { name: '刷新重试' })).toBeVisible()
  await expect(errorPanel.getByRole('link', { name: '返回资源库' })).toBeVisible()
  await expect(page.getByText('Something went wrong!')).toHaveCount(0)
  await expect(page.getByText('Hide Error')).toHaveCount(0)

  await page.unroute('**/_serverFn/**')
  await errorPanel.getByRole('button', { name: '刷新重试' }).click()
  await expect(page).toHaveURL(/\/login\?redirect=%2Fsubmit$/)
  await expect(page.getByRole('heading', { name: '登录' })).toBeVisible()
})

test('shows the shared Chinese error boundary when a child route fails to load', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  let serverFnRequests = 0
  await page.route('**/_serverFn/**', (route) => {
    serverFnRequests += 1
    if (serverFnRequests === 1) return route.continue()
    return route.fulfill({ status: 500, contentType: 'text/plain', body: 'Server failure' })
  })

  await page.getByRole('banner').getByRole('link', { name: '提交站点' }).click()
  await expect(page).toHaveURL(/\/submit$/)

  const errorPanel = page.getByRole('alert')
  await expect(errorPanel).toBeVisible()
  await expect(errorPanel.getByRole('heading', { name: '页面暂时无法加载' })).toBeVisible()
  await expect(errorPanel.getByRole('button', { name: '刷新重试' })).toBeVisible()
  await expect(errorPanel.getByRole('link', { name: '返回资源库' })).toBeVisible()
  expect(serverFnRequests).toBeGreaterThanOrEqual(2)
})
