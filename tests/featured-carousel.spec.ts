import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
    }),
  )
  await page.goto('/', { waitUntil: 'networkidle' })
})

test('shows four curated catalog resources without autoplay', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })
  const slide = carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })

  await expect(carousel).toBeVisible()
  await expect(carousel.getByRole('group', { name: '选择精选资源' }).getByRole('button')).toHaveCount(4)
  await expect(slide.locator('img.site-screenshot')).toHaveAttribute('src', '/api/screenshots/shadcn/ui-7e0a26e411')
  await expect(slide.locator('img.site-screenshot')).toHaveAttribute('loading', 'eager')
  await expect(slide.locator('img.site-screenshot')).toHaveAttribute('fetchpriority', 'high')
  await expect(slide.locator('img.site-screenshot')).toHaveAttribute('width', '700')
  await expect(slide.locator('img.site-screenshot')).toHaveAttribute('height', '600')
  await expect(slide.getByRole('heading', { name: 'shadcn/ui', exact: true })).toBeVisible()
  await expect(slide.locator('.featured-category')).toHaveCSS('background-color', 'rgb(220, 238, 177)')
  await expect(slide).toContainText('组件与区块')
  await expect(slide).toContainText('从可复制组件起步，把基础界面搭成自己的系统。')

  await page.clock.install()
  await page.clock.fastForward(60_000)
  await expect(carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })).toBeVisible()
})

test('changes featured resources with previous, next, and pagination controls', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })

  await carousel.getByRole('button', { name: '下一个精选资源' }).click()
  const secondSlide = carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })
  await expect(secondSlide).toBeVisible()
  await expect(secondSlide.locator('img.site-screenshot')).toHaveAttribute(
    'src',
    '/api/screenshots/realtime-colors-0c098cc28f',
  )
  await expect(secondSlide).toContainText('配色')
  await expect(secondSlide).toContainText('把色板放进真实界面，快速检查配色的气质。')

  await carousel.getByRole('button', { name: '上一个精选资源' }).click()
  await expect(carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })).toBeVisible()

  await carousel.getByRole('button', { name: '显示精选资源：Spline' }).click()
  const thirdSlide = carousel.getByRole('group', { name: '第 3 项：Spline' })
  await expect(thirdSlide).toBeVisible()
  await expect(thirdSlide.locator('img.site-screenshot')).toHaveAttribute('src', '/api/screenshots/spline-cf201dfc9a')
  await expect(thirdSlide).toContainText('图标 / 插画 / 图片 / 3D')
  await expect(thirdSlide).toContainText('用可交互的 3D 场景，为页面添一点空间感。')

  await carousel.getByRole('button', { name: '显示精选资源：Mobbin' }).click()
  const fourthSlide = carousel.getByRole('group', { name: '第 4 项：Mobbin' })
  await expect(fourthSlide).toBeVisible()
  await expect(fourthSlide.locator('img.site-screenshot')).toHaveAttribute('src', '/api/screenshots/mobbin-45d698f630')
  await expect(fourthSlide).toContainText('灵感画廊与对标')
  await expect(fourthSlide).toContainText('浏览真实产品界面，收集值得参考的设计细节。')
})

test('supports keyboard navigation and opens the active resource preview', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })
  const nextButton = carousel.getByRole('button', { name: '下一个精选资源' })

  await nextButton.focus()
  await expect(nextButton).toBeFocused()
  expect(await nextButton.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await page.keyboard.press('ArrowRight')
  await expect(carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })).toBeVisible()

  const previewTrigger = carousel.getByRole('button', { name: '点击查看 Realtime Colors 原始网站预览' })
  await previewTrigger.focus()
  await page.keyboard.press('Space')

  const dialog = page.getByRole('dialog', { name: 'Realtime Colors 原始网页预览' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('link', { name: '新标签打开' })).toHaveAttribute('href', 'https://realtimecolors.com')
})

test('hides featured resources for each active filter and restores them when cleared', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })
  const search = page.getByRole('searchbox', { name: '搜索站点' })

  await search.fill('shadcn')
  await expect(carousel).toHaveCount(0)
  await page.getByRole('button', { name: '清除搜索' }).click()
  await expect(carousel).toBeVisible()

  const toolsCategory = page.getByRole('button', { name: /^工具 / })
  await toolsCategory.click()
  await expect(carousel).toHaveCount(0)
  await toolsCategory.click()
  await expect(carousel).toBeVisible()

  await page.getByRole('button', { name: /功能标签/ }).click()
  const whiteboardTag = page.getByRole('button', { name: /^白板 \d+$/ })
  await whiteboardTag.click()
  await expect(carousel).toHaveCount(0)
  await whiteboardTag.click()
  await expect(carousel).toBeVisible()
})

test('opens a featured resource in the existing preview with a safe new-tab option', async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort())
  const carousel = page.getByRole('region', { name: '精选资源轮播' })

  await carousel.locator('.preview-trigger[aria-label="点击查看 shadcn/ui 原始网站预览"]').click()

  const dialog = page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://ui.shadcn.com')
  const directLink = dialog.getByRole('link', { name: '新标签打开' })
  await expect(directLink).toHaveAttribute('href', 'https://ui.shadcn.com')
  await expect(directLink).toHaveAttribute('target', '_blank')
  await expect(directLink).toHaveAttribute('rel', /noreferrer/)
})

test('removes carousel motion when reduced motion is requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const carousel = page.getByRole('region', { name: '精选资源轮播' })

  await carousel.getByRole('button', { name: '下一个精选资源' }).click()

  await expect(carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })).toBeVisible()
  expect(await carousel.locator('.featured-slide').evaluate((element) => getComputedStyle(element).animationName)).toBe(
    'none',
  )
})

test.describe('touch carousel', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('changes featured resources with a horizontal touch swipe', async ({ page }) => {
    const carousel = page.getByRole('region', { name: '精选资源轮播' })

    await carousel.evaluate((element) => {
      const touchAt = (clientX: number) => new Touch({ identifier: 1, target: element, clientX, clientY: 180 })
      const dispatchTouch = (type: string, clientX: number, touches: Touch[]) => {
        element.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            changedTouches: [touchAt(clientX)],
            touches,
          }),
        )
      }

      dispatchTouch('touchstart', 300, [touchAt(300)])
      dispatchTouch('touchmove', 100, [touchAt(100)])
      dispatchTouch('touchend', 100, [])
    })

    await expect(carousel.getByRole('group', { name: '第 2 项：Realtime Colors' })).toBeVisible()
  })
})
