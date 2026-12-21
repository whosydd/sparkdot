import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow } from './helpers/mobile-layout'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
    }),
  )
  await page.goto('/', { waitUntil: 'networkidle' })
})

test.describe('featured carousel on a phone', () => {
  test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true })

  test('keeps featured resources readable and controls touch-sized without horizontal overflow', async ({ page }) => {
    const carousel = page.getByRole('region', { name: '精选资源轮播' })
    const slide = carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })
    const previewButton = slide.getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })
    const category = slide.getByText('组件与区块', { exact: true })
    const previewAction = slide.getByRole('button', { name: '在预览中打开 shadcn/ui' })

    await expect(previewButton).toBeVisible()
    await expect(category).toBeVisible()
    await expect(slide.getByRole('heading', { name: 'shadcn/ui', exact: true })).toBeVisible()
    await expect(slide).toContainText('从可复制组件起步，把基础界面搭成自己的系统。')
    await expect(previewAction).toBeVisible()

    const slideBounds = await slide.boundingBox()
    const categoryBounds = await category.boundingBox()
    const previewActionBounds = await previewAction.boundingBox()
    expect(slideBounds).not.toBeNull()
    expect(categoryBounds).not.toBeNull()
    expect(previewActionBounds).not.toBeNull()
    expect(categoryBounds!.x).toBeGreaterThanOrEqual(slideBounds!.x - 1)
    expect(categoryBounds!.x + categoryBounds!.width).toBeLessThanOrEqual(slideBounds!.x + slideBounds!.width + 1)
    expect(previewActionBounds!.x).toBeGreaterThanOrEqual(slideBounds!.x - 1)
    expect(previewActionBounds!.x + previewActionBounds!.width).toBeLessThanOrEqual(
      slideBounds!.x + slideBounds!.width + 1,
    )

    await expectNoHorizontalOverflow(page)

    const carouselWidths = await carousel.evaluate((element) => ({
      client: element.clientWidth,
      content: element.scrollWidth,
    }))
    expect(carouselWidths.content).toBeLessThanOrEqual(carouselWidths.client)

    const controlSizes = await carousel
      .getByRole('button', { name: /^(上一个精选资源|下一个精选资源|显示精选资源：)/ })
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const { width, height } = button.getBoundingClientRect()
          return { width, height }
        }),
      )
    expect(controlSizes.length).toBe(6)
    expect(controlSizes.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true)
  })

  test('responds to touch controls and separates vertical scrolling from horizontal swipes', async ({ page }) => {
    const carousel = page.getByRole('region', { name: '精选资源轮播' })
    const secondSlide = carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })
    const nextButton = carousel.getByRole('button', { name: '下一个精选资源' })

    await nextButton.tap()
    await expect(secondSlide).toBeVisible()

    await carousel.getByRole('button', { name: '显示精选资源：Spline' }).tap()
    await expect(carousel.getByRole('group', { name: '第 3 项：Spline' })).toBeVisible()

    const cdp = await page.context().newCDPSession(page)
    const swipe = async (deltaX: number, deltaY: number) => {
      const bounds = await carousel.boundingBox()
      if (!bounds) throw new Error('Featured carousel is not visible')
      const x = Math.round(bounds.x + bounds.width * 0.75)
      const viewportHeight = await page.evaluate(() => window.innerHeight)
      const visibleTop = Math.max(1, bounds.y + 1)
      const visibleBottom = Math.min(viewportHeight - 1, bounds.y + bounds.height - 1)
      const y = Math.round((visibleTop + visibleBottom) / 2)

      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ id: 1, x, y }],
      })
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ id: 1, x: x + deltaX, y: y + deltaY }],
      })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }

    await swipe(-120, 0)
    await expect(carousel.getByRole('group', { name: '第 4 项：Mobbin' })).toBeVisible()

    await swipe(0, -160)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await expect(carousel.getByRole('group', { name: '第 4 项：Mobbin' })).toBeVisible()
    await cdp.detach()
  })
})

test('keeps carousel navigation working at tablet and desktop widths', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })

  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoHorizontalOverflow(page)

    await carousel.getByRole('button', { name: '下一个精选资源' }).click()
    await expect(carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })).toBeVisible()
    await carousel.getByRole('button', { name: '上一个精选资源' }).click()
    await expect(carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })).toBeVisible()
  }
})
