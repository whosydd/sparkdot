import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow } from './helpers/mobile-layout'

const viewports = [
  { width: 320, expectedColumns: 1 },
  { width: 390, expectedColumns: 1 },
  { width: 430, expectedColumns: 1 },
  { width: 768, expectedColumns: 2 },
  { width: 1024, expectedColumns: 2 },
  { width: 1440, expectedColumns: 3 },
]

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/', { waitUntil: 'networkidle' })
})

test('keeps the page and resource cards readable across mobile, tablet, and desktop widths', async ({ page }) => {
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(295)
  await expect(cards.getByRole('heading')).toHaveCount(295)
  await expect(cards.getByRole('button', { name: /^点击查看 .+ 原始网站预览$/ })).toHaveCount(295)
  await expect(cards.getByRole('link', { name: /^打开 .+ 网站$/ })).toHaveCount(295)
  await expect(page.getByText(/付费功能/).first()).toBeVisible()

  const shadcnCard = cards.filter({
    has: page.getByRole('heading', { name: 'shadcn/ui', exact: true }),
  })
  await expect(shadcnCard).toContainText('ui.shadcn.com')
  await expect(shadcnCard).toContainText('把组件源码复制进你的仓库，不装 npm 依赖')
  await expect(shadcnCard).toContainText('新项目起手要一套自己能改的基础件')
  await expect(shadcnCard.getByRole('list', { name: '功能标签' }).getByRole('listitem').first()).toBeVisible()
  await expect(shadcnCard.getByRole('link', { name: '打开 shadcn/ui 网站' })).toBeVisible()

  for (const { width, expectedColumns } of viewports) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoHorizontalOverflow(page, width)

    const cardBounds = await cards.evaluateAll((articles) =>
      articles.map((article) => {
        const { x, y, left, right } = article.getBoundingClientRect()
        return { x: Math.round(x), y: Math.round(y), left, right }
      }),
    )
    const visualOrder = [...cardBounds]
      .map((bounds, index) => ({ ...bounds, index }))
      .sort((first, second) => first.x - second.x || first.y - second.y)
      .map(({ index }) => index)
    const headerBounds = await page.getByRole('banner').boundingBox()
    const footerBounds = await page.getByRole('contentinfo').boundingBox()
    const layout = {
      columns: new Set(cardBounds.map(({ x }) => x)).size,
      cardOrderMatchesReadingOrder: visualOrder.every((index, position) => index === position),
      headerFits: Boolean(headerBounds && headerBounds.x >= -1 && headerBounds.x + headerBounds.width <= width + 1),
      footerFits: Boolean(footerBounds && footerBounds.x >= -1 && footerBounds.x + footerBounds.width <= width + 1),
      allCardsFit: cardBounds.every(({ left, right }) => left >= -1 && right <= width + 1),
    }

    expect(layout.columns, `${width}px catalog columns`).toBe(expectedColumns)
    expect(layout.cardOrderMatchesReadingOrder, `${width}px catalog order`).toBe(true)
    expect(layout.headerFits, `${width}px header`).toBe(true)
    expect(layout.footerFits, `${width}px footer`).toBe(true)
    expect(layout.allCardsFit, `${width}px card bounds`).toBe(true)
  }
})

test.describe('touch resource preview', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('opens a resource preview and keeps its visit action reachable to touch users', async ({ page }) => {
    const card = page.getByRole('article').filter({
      has: page.getByRole('heading', { name: 'shadcn/ui', exact: true }),
    })
    const preview = card.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })

    await preview.scrollIntoViewIfNeeded()
    await expect(preview).toBeVisible()
    await expect(preview.getByText('页面示意', { exact: true })).toBeVisible()
    const previewBounds = await preview.boundingBox()
    expect(previewBounds).not.toBeNull()
    expect(previewBounds!.width).toBeGreaterThanOrEqual(44)
    expect(previewBounds!.height).toBeGreaterThanOrEqual(44)

    await preview.tap()
    await expect(page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })).toBeVisible()
    const visitLink = card.getByRole('link', { name: '打开 shadcn/ui 网站' })
    await expect(visitLink).toBeVisible()
    await expect(visitLink).toHaveAttribute('href', 'https://ui.shadcn.com')
    const visitLinkBounds = await visitLink.boundingBox()
    expect(visitLinkBounds).not.toBeNull()
    expect(visitLinkBounds!.height).toBeGreaterThanOrEqual(44)

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })).toHaveCount(0)
    await page.route('https://**/*', (route) => route.abort())
    await page.route('https://ui.shadcn.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>shadcn/ui</title>',
      }),
    )
    const [openedSite] = await Promise.all([page.waitForEvent('popup'), visitLink.tap()])
    await expect(openedSite).toHaveURL('https://ui.shadcn.com/')
    await openedSite.close()
  })
})
