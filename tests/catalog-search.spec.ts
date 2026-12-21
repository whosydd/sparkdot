import { expect, test } from '@playwright/test'
import { clearAccounts } from './helpers/local-d1'

function trackServerRequests(page: import('@playwright/test').Page): string[] {
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/_serverFn/') || url.pathname.startsWith('/api/auth/get-session')) {
      requests.push(url.pathname)
    }
  })
  return requests
}

function trackSessionRequests(page: import('@playwright/test').Page): string[] {
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/auth/get-session')) {
      requests.push(url.pathname)
      return
    }
    if (!url.pathname.startsWith('/_serverFn/')) return
    const decoded = Buffer.from(url.pathname.slice('/_serverFn/'.length), 'base64url').toString('utf8')
    if (decoded.includes('getSession')) requests.push(url.pathname)
  })
  return requests
}

test.beforeEach(async ({ page }) => {
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('debounces search input into the URL without per-keystroke requests or history entries', async ({ page }) => {
  await page.clock.install()
  await page.goto('/', { waitUntil: 'networkidle' })
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  const serverRequests = trackServerRequests(page)
  const historyLength = await page.evaluate(() => window.history.length)
  const search = page.getByRole('searchbox', { name: '搜索站点' })

  await search.click()
  await page.keyboard.type('r')
  await expect(page).toHaveURL(/\/$/)
  await expect(search).toHaveValue('r')
  await page.clock.runFor(199)
  await expect(page).toHaveURL(/\/$/)
  await page.clock.runFor(1)
  await expect(page).toHaveURL(/\?q=r$/)

  await page.keyboard.type('ealfavicongenerator', { delay: 10 })
  await expect(page).toHaveURL(/\?q=r$/)
  await page.clock.runFor(200)
  await expect(page).toHaveURL(/\?q=realfavicongenerator$/)
  await expect(page.getByRole('heading', { name: 'RealFaviconGenerator', exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)

  expect(serverRequests).toEqual([])
  expect(await page.evaluate(() => window.history.length)).toBe(historyLength)

  await page.getByRole('button', { name: '清除搜索' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(295)
  expect(serverRequests).toEqual([])
})

test('restores filters on refresh and back/forward and clears them immediately', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  const serverRequests = trackServerRequests(page)
  const toolsCategory = page.getByRole('button', { name: /^工具 / })
  const search = page.getByRole('searchbox', { name: '搜索站点' })

  await toolsCategory.click()
  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /功能标签/ }).click()
  await page.getByRole('button', { name: /^白板 \d+$/ }).click()
  await search.fill('手绘风白板')
  await expect(page).toHaveURL(/q=%E6%89%8B%E7%BB%98%E9%A3%8E%E7%99%BD%E6%9D%BF/)
  await expect(page.getByRole('article')).toHaveCount(2)

  await page.goBack()
  await expect(page).toHaveURL(/category=%E5%B7%A5%E5%85%B7/)
  await expect(page).not.toHaveURL(/q=/)
  await expect(page).not.toHaveURL(/tags=/)
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(25)

  await page.goForward()
  await expect(page).toHaveURL(/q=%E6%89%8B%E7%BB%98%E9%A3%8E%E7%99%BD%E6%9D%BF/)
  await expect(search).toHaveValue('手绘风白板')
  await expect(page.getByRole('article')).toHaveCount(2)

  await page.reload({ waitUntil: 'networkidle' })
  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^白板 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('手绘风白板')
  await expect(page.getByRole('article')).toHaveCount(2)

  await page.getByRole('button', { name: '清除搜索' }).click()
  await expect(page).toHaveURL(/category=%E5%B7%A5%E5%85%B7/)
  await expect(page).not.toHaveURL(/q=/)
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(2)

  await page.getByRole('button', { name: '清除所有筛选' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(295)
  expect(serverRequests).toEqual([])
})

test('clears all filters immediately even while a search edit is pending', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  const search = page.getByRole('searchbox', { name: '搜索站点' })

  await page.getByRole('button', { name: /^工具 / }).click()
  await search.fill('shadcn')
  await page.getByRole('button', { name: '清除所有筛选' }).click()

  await expect(page).toHaveURL(/\/$/)
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(295)
  await page.waitForTimeout(350)
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('article')).toHaveCount(295)
})

test('reuses the cached session across path navigation and preloading without extra requests', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  const sessionRequests = trackSessionRequests(page)
  const loginLink = page.getByRole('banner').getByRole('link', { name: '登录' })

  await loginLink.hover()
  await loginLink.click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: '登录' })).toBeVisible()

  await page.getByRole('banner').getByRole('link', { name: 'SparkDot 首页' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('searchbox', { name: '搜索站点' }).fill('realfavicongenerator')
  await expect(page).toHaveURL(/q=realfavicongenerator/)
  await expect(page.getByRole('article')).toHaveCount(1)
  expect(sessionRequests).toEqual([])
})

test('shows the signed-in session on initial load and refresh with a filter URL', async ({ page }) => {
  await clearAccounts()
  const email = 'catalog-session@example.com'
  await page.goto('/register', { waitUntil: 'networkidle' })
  await page.getByLabel('邮箱').fill(email)
  await page.getByLabel('密码').fill('sparkdot-pass-123')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.waitForLoadState('networkidle')

  const serverRequests = trackServerRequests(page)
  const search = page.getByRole('searchbox', { name: '搜索站点' })
  await search.fill('realfavicongenerator')
  await expect(page).toHaveURL(/q=realfavicongenerator/)
  await expect(page.getByRole('banner')).toContainText(email)
  await expect(page.getByRole('article')).toHaveCount(1)
  expect(serverRequests).toEqual([])

  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.getByRole('banner')).toContainText(email)
  await expect(page.getByRole('banner').getByRole('button', { name: '退出登录' })).toBeVisible()
  await expect(search).toHaveValue('realfavicongenerator')
  await expect(page.getByRole('article')).toHaveCount(1)
})
