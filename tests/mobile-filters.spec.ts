import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow } from './helpers/mobile-layout'

test('shows mobile categories in one scrollable row and applies tags from a bottom sheet', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()

  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/#directory', { waitUntil: 'networkidle' })

  const categoryGroup = page.getByRole('group', { name: '按用途筛选站点' })
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const categoryLayout = await categoryGroup.evaluate((group) => {
      const categoryButtons = [...group.querySelectorAll('button')]
      return {
        clientWidth: group.clientWidth,
        scrollWidth: group.scrollWidth,
        rows: new Set(categoryButtons.map((button) => Math.round(button.getBoundingClientRect().top))).size,
      }
    })
    expect(categoryLayout.rows).toBe(1)
    expect(categoryLayout.scrollWidth).toBeGreaterThan(categoryLayout.clientWidth)
    await expectNoHorizontalOverflow(page, width)
  }
  await page.setViewportSize({ width: 390, height: 844 })

  const tagToggle = page.getByRole('button', { name: /^功能标签/ })
  await tagToggle.tap()
  const sheet = page.getByRole('dialog', { name: '筛选功能标签' })
  await expect(sheet).toBeVisible()
  const applyButton = sheet.getByRole('button', { name: /^显示 \d+ 个资源$/ })
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const sheetBounds = await sheet.boundingBox()
    const applyBounds = await applyButton.boundingBox()
    const viewport = page.viewportSize()
    expect(sheetBounds).not.toBeNull()
    expect(applyBounds).not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(sheetBounds!.x).toBeGreaterThanOrEqual(0)
    expect(sheetBounds!.x + sheetBounds!.width).toBeLessThanOrEqual(viewport!.width)
    expect(sheetBounds!.y + sheetBounds!.height).toBeLessThanOrEqual(viewport!.height)
    expect(sheetBounds!.height).toBeLessThan(viewport!.height * 0.78)
    expect(applyBounds!.y + applyBounds!.height).toBeLessThanOrEqual(sheetBounds!.y + sheetBounds!.height)
  }
  await page.setViewportSize({ width: 390, height: 844 })

  const whiteboardTag = sheet.getByRole('button', { name: /^白板 \d+$/ })
  await whiteboardTag.tap()
  await expect(whiteboardTag).toHaveAttribute('aria-pressed', 'true')
  const filteredCount = await page.getByRole('article').count()
  expect(filteredCount).toBeLessThan(295)

  const selectedTags = page.getByRole('group', { name: '已选功能标签' })
  const removeWhiteboard = selectedTags.getByRole('button', { name: '移除标签：白板' })
  await expect(removeWhiteboard).toBeVisible()

  await sheet.getByRole('button', { name: new RegExp(`显示 ${filteredCount} 个资源`) }).tap()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('article')).toHaveCount(filteredCount)

  await removeWhiteboard.tap()
  await expect(page.getByRole('article')).toHaveCount(295)
  await expect(selectedTags).toBeHidden()
  await tagToggle.tap()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(tagToggle).toHaveAttribute('aria-expanded', 'false')
  await tagToggle.tap()
  await expect(sheet).toBeVisible()
  const sheetBounds = await sheet.boundingBox()
  expect(sheetBounds).not.toBeNull()
  await page.mouse.click(4, sheetBounds!.y - 4)
  await expect(sheet).toHaveCount(0)
  await expect(tagToggle).toHaveAttribute('aria-expanded', 'false')
  await expectNoHorizontalOverflow(page, 390)
  await context.close()
})

test('keeps mobile category choices available while browsing deep in the catalog', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()

  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/#directory', { waitUntil: 'networkidle' })

  const categoryGroup = page.getByRole('group', { name: '按用途筛选站点' })
  const headerBounds = await page.getByRole('banner').boundingBox()
  await page.getByRole('article').last().scrollIntoViewIfNeeded()

  const categoryBounds = await categoryGroup.boundingBox()
  expect(headerBounds).not.toBeNull()
  expect(categoryBounds).not.toBeNull()
  expect(categoryBounds!.y).toBeGreaterThanOrEqual(headerBounds!.y + headerBounds!.height - 1)
  expect(categoryBounds!.y).toBeLessThan(headerBounds!.y + headerBounds!.height + 12)

  const toolsCategory = categoryGroup.getByRole('button', { name: /^工具 \d+$/ })
  await expect(toolsCategory).toBeVisible()
  await toolsCategory.tap()
  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(25)

  await context.close()
})

test('keeps mobile filters reachable and preserves catalog behavior at phone, tablet, and desktop widths', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()

  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/#directory', { waitUntil: 'networkidle' })

  const categoryGroup = page.getByRole('group', { name: '按用途筛选站点' })
  const categories = categoryGroup.getByRole('button')
  const search = page.getByRole('searchbox', { name: '搜索站点' })

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.getByRole('region', { name: '资源库' }).scrollIntoViewIfNeeded()

    await expect(categories).toHaveCount(12)
    await expect(search).toBeVisible()
    await expectNoHorizontalOverflow(page, width)

    if (width <= 720) {
      const searchBounds = await search.boundingBox()
      const resultBounds = await page.getByRole('status', { name: '资源筛选结果' }).boundingBox()
      const categoryBounds = await categoryGroup.boundingBox()

      expect(searchBounds).not.toBeNull()
      expect(resultBounds).not.toBeNull()
      expect(categoryBounds).not.toBeNull()
      expect(searchBounds!.y).toBeLessThan(categoryBounds!.y)
      expect(resultBounds!.y).toBeLessThan(categoryBounds!.y)

      const categoryHeights = await categories.evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().height),
      )
      expect(categoryHeights.every((height) => height >= 44)).toBe(true)
    } else {
      const sidebarBounds = await page.getByRole('complementary', { name: '资源分类与筛选' }).boundingBox()
      const canvasBounds = await page.getByRole('region', { name: '资源浏览画布' }).boundingBox()

      expect(sidebarBounds).not.toBeNull()
      expect(canvasBounds).not.toBeNull()
      expect(canvasBounds!.x).toBeGreaterThanOrEqual(sidebarBounds!.x + sidebarBounds!.width - 1)
    }

    const componentsCategory = categoryGroup.getByRole('button', { name: /^组件与区块 / })
    await componentsCategory.tap()
    await expect(componentsCategory).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('article')).toHaveCount(33)
    await componentsCategory.tap()
    await expect(page.getByRole('article')).toHaveCount(295)
  }

  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByRole('region', { name: '资源库' }).scrollIntoViewIfNeeded()

  const lastCategory = categoryGroup.getByRole('button', { name: /^AI 设计提示词与规范 / })
  await lastCategory.tap()
  await expect(lastCategory).toHaveAttribute('aria-pressed', 'true')
  await lastCategory.tap()

  const tagToggle = page.getByRole('button', { name: /^功能标签/ })
  await expect(tagToggle).toHaveAttribute('aria-expanded', 'false')
  await tagToggle.tap()
  const tagSheet = page.getByRole('dialog', { name: '筛选功能标签' })
  await expect(tagSheet).toBeVisible()

  const whiteboardTag = tagSheet.getByRole('button', { name: /^白板 \d+$/ })
  await whiteboardTag.tap()
  await expect(whiteboardTag).toHaveAttribute('aria-pressed', 'true')
  const filteredTagCount = await page.getByRole('article').count()
  expect(filteredTagCount).toBeLessThan(295)
  await expect(page.getByRole('group', { name: '已选功能标签' })).toBeVisible()
  await tagSheet.getByRole('button', { name: '清除', exact: true }).tap()
  await expect(whiteboardTag).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('article')).toHaveCount(295)
  await tagSheet.getByRole('button', { name: '显示 295 个资源' }).tap()
  await expect(tagSheet).toHaveCount(0)
  await expect(tagToggle).toHaveAttribute('aria-expanded', 'false')

  await page.getByRole('button', { name: /^工具 / }).tap()
  await tagToggle.tap()
  await expect(tagSheet).toBeVisible()
  const whiteboardOption = tagSheet.getByRole('button', { name: /^白板 \d+$/ })
  await whiteboardOption.tap()
  const codeToolsOption = tagSheet.getByRole('button', { name: /^代码工具 \d+$/ })
  await codeToolsOption.tap()
  const matchingTagCount = await page.getByRole('article').count()
  await tagSheet.getByRole('button', { name: new RegExp(`显示 ${matchingTagCount} 个资源`) }).tap()
  await expect(tagSheet).toHaveCount(0)
  await search.fill('手绘风白板')

  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Excalidraw', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'tldraw', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/q=%E6%89%8B%E7%BB%98%E9%A3%8E%E7%99%BD%E6%9D%BF/)
  await page.reload({ waitUntil: 'networkidle' })

  await expect(page.getByRole('button', { name: /^工具 / })).toHaveAttribute('aria-pressed', 'true')
  await expect(tagToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(tagSheet).toBeVisible()
  await expect(search).toHaveValue('手绘风白板')
  await expect(page.getByRole('article')).toHaveCount(2)
  const reloadedWhiteboardOption = tagSheet.getByRole('button', { name: /^白板 \d+$/ })
  await expect(reloadedWhiteboardOption).toHaveAttribute('aria-pressed', 'true')
  await expect(tagSheet.getByRole('button', { name: /^代码工具 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await tagSheet.getByRole('button', { name: '显示 2 个资源' }).tap()
  await expect(tagSheet).toHaveCount(0)

  const clearSearch = page.getByRole('button', { name: '清除搜索' })
  await expect(clearSearch).toBeVisible()
  expect((await clearSearch.boundingBox())?.height).toBeGreaterThanOrEqual(40)
  await clearSearch.tap()
  await expect(search).toHaveValue('')
  await expect(page.getByRole('button', { name: /^工具 / })).toHaveAttribute('aria-pressed', 'true')
  const selectedTags = page.getByRole('group', { name: '已选功能标签' })
  await expect(selectedTags.getByRole('button', { name: '移除标签：白板' })).toBeVisible()
  await expectNoHorizontalOverflow(page, 320)

  await search.fill('no-such-mobile-resource')
  await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toBeVisible()
  const clearAll = page.getByRole('button', { name: '清除所有筛选' })
  await expect(clearAll).toBeVisible()
  expect((await clearAll.boundingBox())?.height).toBeGreaterThanOrEqual(40)
  await expectNoHorizontalOverflow(page, 320)
  await clearAll.tap()
  await expect(page).toHaveURL('/')
  await expect(search).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(295)

  await context.close()
})
