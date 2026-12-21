import { expect, test } from '@playwright/test'

test.describe('mobile original-site preview', () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true })

  test('fits each viewport and supports touch scrolling, new-tab access, and dismissal', async ({ page }) => {
    await page.route('https://**/*', (route) => route.abort())
    await page.route('**/api/screenshots/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />',
      }),
    )
    await page.route('https://ui.shadcn.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><main style="height: 2400px">Scrollable original site preview</main>',
      }),
    )
    await page.goto('/', { waitUntil: 'networkidle' })

    const trigger = page
      .getByRole('region', { name: '资源浏览画布' })
      .getByRole('button', { name: '点击查看 shadcn/ui 原始网站预览' })
    await trigger.scrollIntoViewIfNeeded()
    await trigger.tap()

    const dialog = page.getByRole('dialog', { name: 'shadcn/ui 原始网页预览' })
    const title = dialog.getByText('shadcn/ui', { exact: true })
    const domain = dialog.getByText('ui.shadcn.com', { exact: true })
    const newTabLink = dialog.getByRole('link', { name: '新标签打开' })
    const closeButton = dialog.getByRole('button', { name: '关闭网页预览' })
    const iframe = dialog.getByTitle('shadcn/ui 原始网站')
    await expect(dialog).toBeVisible()

    const viewports = [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ]

    for (const size of viewports) {
      await page.setViewportSize(size)
      await expect(title).toHaveText('shadcn/ui')
      await expect(domain).toHaveText('ui.shadcn.com')
      await expect(newTabLink).toBeVisible()
      await expect(closeButton).toBeVisible()

      const bounds = await dialog.boundingBox()
      const viewport = page.viewportSize()
      expect(bounds).not.toBeNull()
      expect(viewport).not.toBeNull()
      expect(bounds!.x).toBeGreaterThanOrEqual(8)
      expect(bounds!.y).toBeGreaterThanOrEqual(8)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width - 8)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport!.height - 8)

      const titleBounds = await title.boundingBox()
      const domainBounds = await domain.boundingBox()
      const linkBounds = await newTabLink.boundingBox()
      const closeBounds = await closeButton.boundingBox()
      expect(titleBounds).not.toBeNull()
      expect(domainBounds).not.toBeNull()
      expect(linkBounds).not.toBeNull()
      expect(closeBounds).not.toBeNull()
      const textAndControlsOverlap = [titleBounds!, domainBounds!].some((textBounds) =>
        [linkBounds!, closeBounds!].some(
          (controlBounds) =>
            textBounds.x < controlBounds.x + controlBounds.width &&
            textBounds.x + textBounds.width > controlBounds.x &&
            textBounds.y < controlBounds.y + controlBounds.height &&
            textBounds.y + textBounds.height > controlBounds.y,
        ),
      )
      expect(textAndControlsOverlap).toBe(false)

      if (size.width <= 960) {
        expect(linkBounds!.width).toBeGreaterThanOrEqual(44)
        expect(linkBounds!.height).toBeGreaterThanOrEqual(44)
        expect(closeBounds!.width).toBeGreaterThanOrEqual(44)
        expect(closeBounds!.height).toBeGreaterThanOrEqual(44)
      }

      const frameBounds = await iframe.boundingBox()
      expect(frameBounds).not.toBeNull()
      expect(frameBounds!.height).toBeGreaterThan(100)
    }

    await page.setViewportSize({ width: 320, height: 568 })
    const previewFrame = page.frames().find((frame) => frame.url().startsWith('https://ui.shadcn.com'))
    expect(previewFrame).toBeDefined()
    const iframeBounds = await iframe.boundingBox()
    expect(iframeBounds).not.toBeNull()
    const cdp = await page.context().newCDPSession(page)
    const touchX = iframeBounds!.x + iframeBounds!.width / 2
    const touchStartY = iframeBounds!.y + iframeBounds!.height * 0.75
    const touchEndY = iframeBounds!.y + iframeBounds!.height * 0.3
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: touchX, y: touchStartY, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: touchX, y: touchStartY - 40, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: touchX, y: touchEndY, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect
      .poll(async () => previewFrame!.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
      .toBeGreaterThan(0)
    await cdp.detach()

    const [popup] = await Promise.all([page.waitForEvent('popup'), newTabLink.tap()])
    await expect(popup).toHaveURL('https://ui.shadcn.com/')
    await popup.close()

    await closeButton.tap()
    await expect(dialog).toHaveCount(0)
    expect(await page.evaluate(() => window.scrollX)).toBe(0)
    const pageCanScrollAfterClose = await page.evaluate(() => {
      window.scrollTo(0, 0)
      window.scrollBy(0, 80)
      return window.scrollY > 0
    })
    expect(pageCanScrollAfterClose).toBe(true)

    await trigger.scrollIntoViewIfNeeded()
    const pageScrollBeforeOpen = await page.evaluate(() => window.scrollY)
    await trigger.tap()
    await expect(dialog).toBeVisible()
    await closeButton.tap()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(pageScrollBeforeOpen)

    await trigger.tap()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(pageScrollBeforeOpen)

    await trigger.tap()
    await expect(dialog).toBeVisible()
    await page.touchscreen.tap(2, 2)
    await expect(dialog).toHaveCount(0)
  })
})
