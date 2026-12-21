import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow } from './helpers/mobile-layout'

const phoneWidths = [320, 390, 430]
const responsiveWidths = [320, 390, 430, 768, 1024, 1440]

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/', { waitUntil: 'networkidle' })
})

test('keeps the homepage within phone, tablet, and desktop viewport widths', async ({ page }) => {
  for (const width of responsiveWidths) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByRole('main')).toBeVisible()
    await expectNoHorizontalOverflow(page, width)

    if (width === 1440) {
      const sidebarBounds = await page.getByRole('complementary', { name: '资源分类与筛选' }).boundingBox()
      const canvasBounds = await page.getByRole('region', { name: '资源浏览画布' }).boundingBox()
      expect(sidebarBounds).not.toBeNull()
      expect(canvasBounds).not.toBeNull()
      expect(sidebarBounds!.x).toBeLessThan(canvasBounds!.x)
    }
  }
})

test('puts mobile search within reach before the complete category list', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: '搜索站点' })
  const categories = page.getByRole('group', { name: '按用途筛选站点' })

  for (const width of phoneWidths) {
    await page.setViewportSize({ width, height: 844 })
    const searchBounds = await search.boundingBox()
    const categoryBounds = await categories.boundingBox()

    expect(searchBounds).not.toBeNull()
    expect(categoryBounds).not.toBeNull()
    expect(searchBounds!.y).toBeLessThan(categoryBounds!.y)

    await search.fill('shadcn')
    await expect(
      page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'shadcn/ui', exact: true }) }),
    ).toBeVisible()
    await search.clear()
  }
})

test('keeps the resource preview dialog inside a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const canvas = page.getByRole('region', { name: '资源浏览画布' })
  await canvas.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' }).click()

  const dialog = page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('link', { name: '新标签打开' })).toBeVisible()
  const bounds = await dialog.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.y).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844)
})
