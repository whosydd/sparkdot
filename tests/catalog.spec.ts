import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

type CatalogSite = {
  name: string
  url: string
  domain: string
  category: string
  description: string
  useCase: string
  tags: string[]
  paid: boolean
}

const sites = JSON.parse(
  readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'data', 'sites.json'), 'utf8'),
) as CatalogSite[]

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/', { waitUntil: 'networkidle' })
})

test('renders the full catalog in one main landmark', async ({ page }) => {
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(page.getByRole('article')).toHaveCount(295)
  const resourceUrls = await page
    .getByRole('article')
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
  expect(new Set(resourceUrls).size).toBe(295)
  await expect(page.getByRole('group', { name: '按用途筛选站点' }).getByRole('button')).toHaveCount(12)
})

test('resource cards explain their use and mark paid features', async ({ page }) => {
  const shadcn = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'shadcn/ui', exact: true }),
  })
  const motionInDesign = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Motion In Design', exact: true }),
  })

  const shadcnSite = sites.find((site) => site.name === 'shadcn/ui')
  if (!shadcnSite) throw new Error('shadcn/ui is missing from the catalog fixture')

  await expect(shadcn).toContainText(shadcnSite.category)
  await expect(shadcn).toContainText(shadcnSite.domain)
  await expect(shadcn).toContainText(shadcnSite.description)
  await expect(shadcn).toContainText(shadcnSite.useCase)
  await expect(shadcn.getByRole('list', { name: '功能标签' }).getByRole('listitem')).toHaveText(shadcnSite.tags)
  await expect(shadcn.getByRole('link', { name: `打开 ${shadcnSite.name} 网站` })).toHaveAttribute(
    'href',
    shadcnSite.url,
  )
  await expect(shadcn.getByText('付费功能')).toHaveCount(0)
  await expect(motionInDesign.getByText('付费功能')).toBeVisible()
})

test('shows catalog totals and filter counts that match the catalog data', async ({ page }) => {
  const categoryCounts = new Map<string, number>()
  const tagCounts = new Map<string, number>()
  for (const site of sites) {
    categoryCounts.set(site.category, (categoryCounts.get(site.category) ?? 0) + 1)
    for (const tag of site.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }

  await expect(page.getByText(`${sites.length} 个精选站点`).first()).toBeVisible()
  await expect(page.getByText(`${sites.length} 个已收录站点`)).toBeVisible()
  await expect(page.getByText(`${sites.length} SITES · ${categoryCounts.size} CATEGORIES`)).toBeVisible()

  const categoryGroup = page.getByRole('group', { name: '按用途筛选站点' })
  await expect(categoryGroup.getByRole('button')).toHaveCount(categoryCounts.size + 1)
  for (const [category, count] of categoryCounts) {
    await expect(categoryGroup.getByRole('button', { name: new RegExp(`^${category} `) })).toContainText(String(count))
  }

  await page.getByRole('button', { name: '功能标签' }).click()
  const tagGroup = page.getByRole('group', { name: '按功能标签筛选' })
  await expect(tagGroup.getByRole('button')).toHaveCount(tagCounts.size)
  for (const [tag, count] of tagCounts) {
    await expect(tagGroup.getByRole('button', { name: `${tag} ${count}`, exact: true })).toBeVisible()
  }
})

test('searches site names without case sensitivity', async ({ page }) => {
  await page.getByRole('searchbox', { name: '搜索站点' }).fill('realfavicongenerator')

  await expect(page).toHaveURL(/q=realfavicongenerator/)
  await expect(page.getByRole('heading', { name: 'RealFaviconGenerator', exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)
})

test('combines category, multiple tags, and search across reloads', async ({ page }) => {
  const toolsCategory = page.getByRole('button', { name: /^工具 / })
  await toolsCategory.click()
  await page.getByRole('button', { name: /功能标签/ }).click()
  await page.getByRole('button', { name: /^白板 \d+$/ }).click()
  await page.getByRole('button', { name: /^代码工具 \d+$/ }).click()
  await page.getByRole('searchbox', { name: '搜索站点' }).fill('手绘风白板')

  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Excalidraw', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'tldraw', exact: true })).toBeVisible()
  const filterUrl = new URL(page.url())
  expect(filterUrl.searchParams.get('q')).toBe('手绘风白板')
  expect(filterUrl.searchParams.get('category')).toBe('工具')
  expect(JSON.parse(filterUrl.searchParams.get('tags') ?? '[]')).toEqual(['白板', '代码工具'])

  await page.reload({ waitUntil: 'networkidle' })

  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^白板 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^代码工具 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(2)
})

test('clears combined filters from an empty state and restores the catalog', async ({ page }) => {
  await page.getByRole('button', { name: /^工具 / }).click()
  await page.getByRole('button', { name: /功能标签/ }).click()
  await page.getByRole('button', { name: /^白板 \d+$/ }).click()
  await page.getByRole('searchbox', { name: '搜索站点' }).fill('no-such-resource-zzzz')

  await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toBeVisible()
  await expect(page.getByRole('button', { name: '清除筛选' })).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()

  await expect(page).toHaveURL('/')
  await expect(page.getByRole('searchbox', { name: '搜索站点' })).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(295)
})

test('opens resource links safely in a new tab', async ({ page }) => {
  const excalidrawLink = page.getByRole('link', { name: '打开 Excalidraw 网站' })

  await expect(excalidrawLink).toHaveAttribute('href', 'https://excalidraw.com')
  await expect(excalidrawLink).toHaveAttribute('target', '_blank')
  await expect(excalidrawLink).toHaveAttribute('rel', /noreferrer/)
})

test('keeps the TSDO Site link and original-site preview on HTTPS', async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort())
  const tsdoSite = sites.find((site) => site.name === 'TSDO')
  if (!tsdoSite) throw new Error('TSDO is missing from the catalog fixture')
  expect(tsdoSite.url).toBe('https://www.tsdo.jp')
  expect(tsdoSite.domain).toBe('tsdo.jp')

  const tsdo = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'TSDO', exact: true }),
  })
  await expect(tsdo.getByRole('link', { name: '打开 TSDO 网站' })).toHaveAttribute('href', 'https://www.tsdo.jp')

  await tsdo.getByRole('button', { name: '点击查看 TSDO 原始网站预览' }).click()
  const dialog = page.getByRole('dialog', { name: 'TSDO 原始网页预览' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://www.tsdo.jp')
  await expect(dialog.getByRole('link', { name: '新标签打开' })).toHaveAttribute('href', 'https://www.tsdo.jp')
})

test('loads screenshots only from the same-origin screenshot route', async ({ page }) => {
  await page.unroute('**/api/screenshots/**')
  const requestedUrls: string[] = []
  page.on('request', (request) => requestedUrls.push(request.url()))
  await page.route('**/api/screenshots/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
    }),
  )
  await page.reload({ waitUntil: 'networkidle' })

  const carouselScreenshot = page.getByRole('region', { name: '精选资源轮播' }).locator('img.site-screenshot')
  await expect(carouselScreenshot).toHaveAttribute('src', '/api/screenshots/shadcn/ui-7e0a26e411')
  await expect(carouselScreenshot).toHaveAttribute('loading', 'eager')
  await expect(carouselScreenshot).toHaveAttribute('fetchpriority', 'high')
  await expect(carouselScreenshot).toHaveAttribute('width', '700')
  await expect(carouselScreenshot).toHaveAttribute('height', '600')

  const firstCardScreenshot = page.getByRole('article').first().locator('img.site-screenshot')
  await expect(firstCardScreenshot).toHaveAttribute('src', '/api/screenshots/shadcn/ui-7e0a26e411')
  await expect(firstCardScreenshot).toHaveAttribute('loading', 'lazy')
  await expect(firstCardScreenshot).toHaveAttribute('width', '700')
  await expect(firstCardScreenshot).toHaveAttribute('height', '600')
  expect(await firstCardScreenshot.getAttribute('fetchpriority')).not.toBe('high')

  const screenshotRequestPaths = requestedUrls
    .map((url) => new URL(url))
    .filter((url) => url.pathname.startsWith('/api/screenshots/'))
  expect(screenshotRequestPaths.length).toBeGreaterThan(0)
  expect(requestedUrls.filter((url) => url.includes('thum.io'))).toEqual([])
})

test('loads original-site screenshots lazily as cards approach the viewport', async ({ page }) => {
  await page.unroute('**/api/screenshots/**')
  let screenshotRequests = 0
  await page.route('**/api/screenshots/**', async (route) => {
    screenshotRequests += 1
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
    })
  })
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.reload({ waitUntil: 'domcontentloaded' })

  const firstScreenshot = page.getByRole('article').first().locator('img.site-screenshot')
  await expect(firstScreenshot).toHaveAttribute('src', '/api/screenshots/shadcn/ui-7e0a26e411')
  await expect(firstScreenshot).toHaveAttribute('loading', 'lazy')
  await expect(firstScreenshot).toHaveAttribute('width', '700')
  await expect(firstScreenshot).toHaveAttribute('height', '600')
  await expect.poll(() => firstScreenshot.evaluate((element) => (element as HTMLImageElement).complete)).toBe(true)
  await expect.poll(() => firstScreenshot.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(1)
  const requestsBeforeScrolling = screenshotRequests
  expect(requestsBeforeScrolling).toBeGreaterThan(0)
  expect(requestsBeforeScrolling).toBeLessThan(295)

  const lastCard = page.getByRole('article').last()
  const lastScreenshot = lastCard.locator('img.site-screenshot')
  await lastCard.scrollIntoViewIfNeeded()
  await expect.poll(() => lastScreenshot.evaluate((element) => (element as HTMLImageElement).complete)).toBe(true)
  expect(screenshotRequests).toBeGreaterThan(requestsBeforeScrolling)
})

test('shows the category illustration when a site screenshot returns 404', async ({ page }) => {
  await page.unroute('**/api/screenshots/**')
  await page.route('**/api/screenshots/**', (route) => route.fulfill({ status: 404 }))
  await page.reload({ waitUntil: 'networkidle' })

  const shadcn = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'shadcn/ui', exact: true }),
  })
  const preview = shadcn.locator('.site-preview')
  await preview.locator('.preview-trigger').scrollIntoViewIfNeeded()

  await expect(preview.locator('.preview-browser-bar')).toContainText('ui.shadcn.com')
  await expect(preview.locator('.preview-canvas .components-layout')).toBeVisible()
  await expect(preview.locator('.site-screenshot')).toHaveCount(0)
  await expect(shadcn).toContainText('把组件源码复制进你的仓库，不装 npm 依赖')
  await expect(shadcn).toContainText('新项目起手要一套自己能改的基础件')
  await expect(shadcn.getByRole('link', { name: '打开 shadcn/ui 网站' })).toBeVisible()
})

test('reveals a recognizable radial preview action on hover and keyboard focus', async ({ page }) => {
  const libraryCanvas = page.getByRole('region', { name: '资源浏览画布' })
  const trigger = libraryCanvas.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })
  const overlay = trigger.locator('.preview-dim-mask')
  const action = trigger.locator('.preview-open-button')

  await trigger.hover()
  await expect(action).toBeVisible()
  await expect(overlay).toHaveCSS('opacity', '1')
  expect(await overlay.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgba(28, 30, 35, 0.4)')
  expect(await action.evaluate((element) => getComputedStyle(element).maskImage)).toContain('radial-gradient')

  await page.getByRole('searchbox', { name: '搜索站点' }).focus()
  await page.keyboard.press('Tab')
  await expect(trigger).toBeFocused()
  expect(await trigger.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await expect(action).toBeVisible()
  await expect(overlay).toHaveCSS('opacity', '1')
})

test('opens a centered original-site dialog and dismisses it with Escape', async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort())
  const libraryCanvas = page.getByRole('region', { name: '资源浏览画布' })
  const trigger = libraryCanvas.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })
  const dialog = page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })

  await trigger.click()

  await expect(dialog).toBeVisible()
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://ui.shadcn.com')
  const directLink = dialog.getByRole('link', { name: '新标签打开' })
  await expect(directLink).toHaveAttribute('href', 'https://ui.shadcn.com')
  await expect(directLink).toHaveAttribute('target', '_blank')
  await expect(directLink).toHaveAttribute('rel', /noreferrer/)

  const bounds = await dialog.boundingBox()
  expect(bounds).not.toBeNull()
  expect(Math.abs(bounds!.x + bounds!.width / 2 - 640)).toBeLessThan(1)
  expect(Math.abs(bounds!.y + bounds!.height / 2 - 360)).toBeLessThan(1)

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('keeps preview usable when reduced motion is requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://**/*', (route) => route.abort())
  const libraryCanvas = page.getByRole('region', { name: '资源浏览画布' })
  const trigger = libraryCanvas.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })
  const action = trigger.locator('.preview-open-button')

  await trigger.focus()
  await expect(action).toBeVisible()
  expect(await action.evaluate((element) => getComputedStyle(element, '::before').display)).toBe('none')
  await page.keyboard.press('Space')
  await expect(page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })).toBeVisible()
})

test.describe('touch preview', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('opens the original-site preview when the screenshot is tapped', async ({ page }) => {
    await page.route('https://**/*', (route) => route.abort())
    const libraryCanvas = page.getByRole('region', { name: '资源浏览画布' })
    await libraryCanvas.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' }).tap()
    const dialog = page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })

    await expect(dialog).toBeVisible()
    const bounds = await dialog.boundingBox()
    const viewport = page.viewportSize()
    expect(bounds).not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(Math.abs(bounds!.x + bounds!.width / 2 - viewport!.width / 2)).toBeLessThan(1)
    expect(Math.abs(bounds!.y + bounds!.height / 2 - viewport!.height / 2)).toBeLessThan(1)
  })
})

test('filters categories from the keyboard with a visible focus state', async ({ page }) => {
  const componentsCategory = page.getByRole('button', { name: /^组件与区块 / })

  let reachedCategory = false
  for (let tab = 0; tab < 40; tab += 1) {
    await page.keyboard.press('Tab')
    if (await componentsCategory.evaluate((element) => element === document.activeElement)) {
      reachedCategory = true
      break
    }
  }

  expect(reachedCategory).toBe(true)
  await expect(componentsCategory).toBeFocused()
  expect(await componentsCategory.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await page.keyboard.press('Enter')

  await expect(componentsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(33)
})
