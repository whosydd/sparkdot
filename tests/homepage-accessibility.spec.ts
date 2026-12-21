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

test('uses the catalog title as the only visible level-one heading without hidden hero markup', async ({ page }) => {
  const heading = page.getByRole('heading', { level: 1 })

  await expect(heading).toHaveCount(1)
  await expect(heading).toBeVisible()
  await expect(heading).toHaveText('资源库.')
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('.hero')).toHaveCount(0)
})

test('gives carousel slides and arrow controls valid grouping semantics', async ({ page }) => {
  const carousel = page.getByRole('region', { name: '精选资源轮播' })
  const slide = carousel.getByRole('group', { name: '第 1 项：shadcn/ui' })
  const navigationGroup = carousel.getByRole('group', { name: '轮播导航' })

  await expect(slide).toBeVisible()
  await expect(slide).not.toHaveJSProperty('tagName', 'ARTICLE')
  await expect(navigationGroup).toBeVisible()
  await expect(navigationGroup.getByRole('button')).toHaveCount(2)
})

test('keeps carousel arrows and search hints above contrast thresholds', async ({ page }) => {
  const results = await page.evaluate(() => {
    const parse = (color: string) => {
      const match = color.match(/rgba?\(([^)]+)\)/)
      if (!match) throw new Error(`Unexpected color: ${color}`)
      const [r, g, b, a = 1] = match[1]
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number)
      return { r, g, b, a }
    }
    const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const channel = (value: number) => {
        const normalized = value / 255
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const contrast = (foreground: string, background: string) => {
      const foregroundLuminance = luminance(parse(foreground))
      const backgroundLuminance = luminance(parse(background))
      return (
        (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
        (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
      )
    }
    const arrowButtons = [
      '.featured-arrow-controls button:first-child',
      '.featured-arrow-controls button:last-child',
    ].map((selector) => {
      const button = document.querySelector(selector)
      if (!(button instanceof HTMLElement)) throw new Error(`Missing arrow button: ${selector}`)
      const style = getComputedStyle(button)
      return {
        hasIcon: button.querySelector('svg') !== null,
        text: button.textContent?.trim() ?? '',
        backgroundAlpha: parse(style.backgroundColor).a,
        ratio: contrast(style.color, style.backgroundColor),
      }
    })
    const search = document.querySelector('.search-wrap input')
    const hint = document.querySelector('.search-hint')
    if (!(search instanceof HTMLInputElement)) throw new Error('Missing search input')
    if (!(hint instanceof HTMLElement)) throw new Error('Missing search hint')
    const placeholderStyle = getComputedStyle(search, '::placeholder')
    const hintStyle = getComputedStyle(hint)
    return {
      arrowButtons,
      placeholder: {
        opacity: placeholderStyle.opacity,
        ratio: contrast(placeholderStyle.color, 'rgb(255, 255, 255)'),
      },
      hint: {
        hasIcon: hint.querySelector('svg') !== null,
        text: hint.textContent?.trim() ?? '',
        ratio: contrast(hintStyle.color, hintStyle.backgroundColor),
      },
    }
  })

  for (const button of results.arrowButtons) {
    expect(button.hasIcon).toBe(true)
    expect(button.text).toBe('')
    expect(button.backgroundAlpha).toBe(1)
    expect(button.ratio).toBeGreaterThanOrEqual(4.5)
  }
  expect(Number(results.placeholder.opacity)).toBe(1)
  expect(results.placeholder.ratio).toBeGreaterThanOrEqual(4.5)
  expect(results.hint.hasIcon).toBe(true)
  expect(results.hint.text).toBe('')
  expect(results.hint.ratio).toBeGreaterThanOrEqual(4.5)
})
