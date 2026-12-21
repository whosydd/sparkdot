import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow } from './helpers/mobile-layout'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
  await page.goto('/', { waitUntil: 'networkidle' })
})

test('shows varied resource cards without clipping their details or actions', async ({ page }) => {
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(295)

  const cardDetails = await cards.evaluateAll((articles) =>
    articles.map((article) => {
      const element = <T extends HTMLElement>(selector: string) => article.querySelector<T>(selector)
      const heading = element<HTMLHeadingElement>('h3')
      const domain = element<HTMLElement>('.site-domain')
      const description = element<HTMLElement>('.site-description')
      const useCase = element<HTMLElement>('.site-use-case p')
      const tags = element<HTMLElement>('.site-tags')
      const preview = element<HTMLElement>('[role="button"]')
      const link = element<HTMLAnchorElement>('a')
      const cardBounds = article.getBoundingClientRect()
      const linkBounds = link?.getBoundingClientRect()
      const textFits = (text: HTMLElement | null) =>
        text !== null && text.scrollHeight <= text.clientHeight + 1 && text.scrollWidth <= text.clientWidth + 1
      const orderedSections = [
        element<HTMLElement>('.card-topline'),
        element<HTMLElement>('.site-identity'),
        description,
        element<HTMLElement>('.site-use-case'),
        element<HTMLElement>('.site-card-bottom'),
      ].filter((section): section is HTMLElement => section !== null)

      return {
        name: heading?.innerText.trim(),
        domain: domain?.innerText.trim(),
        description: description?.innerText.trim(),
        useCase: useCase?.innerText.trim(),
        tags: tags?.innerText.trim(),
        hasPreview: Boolean(preview?.querySelector('img, .preview-canvas')),
        hasVisitLink: Boolean(link?.href),
        hasPaidMarker: Boolean(element('.paid-label')),
        textFits: [heading, domain, description, useCase, tags].every(textFits),
        linkFits: Boolean(
          linkBounds &&
            linkBounds.left >= cardBounds.left - 1 &&
            linkBounds.right <= cardBounds.right + 1 &&
            linkBounds.top >= cardBounds.top - 1 &&
            linkBounds.bottom <= cardBounds.bottom + 1,
        ),
        sectionsDoNotOverlap: orderedSections.every(
          (section, index) =>
            index === 0 ||
            section.getBoundingClientRect().top >= orderedSections[index - 1].getBoundingClientRect().bottom - 1,
        ),
        height: cardBounds.height,
        previewHeight: preview?.getBoundingClientRect().height ?? 0,
      }
    }),
  )

  expect(
    cardDetails.every(
      (card) =>
        card.name &&
        card.domain &&
        card.description &&
        card.useCase &&
        card.tags &&
        card.hasPreview &&
        card.hasVisitLink &&
        card.textFits &&
        card.linkFits &&
        card.sectionsDoNotOverlap,
    ),
  ).toBe(true)
  expect(cardDetails.some((card) => card.hasPaidMarker)).toBe(true)
  expect(
    Math.max(...cardDetails.map((card) => card.height)) - Math.min(...cardDetails.map((card) => card.height)),
  ).toBeGreaterThan(100)
  expect(new Set(cardDetails.map((card) => card.previewHeight)).size).toBeGreaterThan(1)
})

test('keeps the visual and keyboard sequence aligned with the catalog order', async ({ page }) => {
  const cards = page.getByRole('article')
  const positions = await cards.evaluateAll((articles) =>
    articles.map((article, index) => {
      const { x, y } = article.getBoundingClientRect()
      return { index, x: Math.round(x), y: Math.round(y) }
    }),
  )
  const visualOrder = [...positions]
    .sort((first, second) => first.x - second.x || first.y - second.y)
    .map(({ index }) => index)

  expect(visualOrder).toEqual(positions.map(({ index }) => index))

  const firstCard = cards.first()
  const secondCard = cards.nth(1)
  const firstPreview = firstCard.getByRole('button')
  const firstVisitLink = firstCard.getByRole('link')
  const secondPreview = secondCard.getByRole('button')

  await firstPreview.focus()
  await page.keyboard.press('Tab')
  await expect(firstVisitLink).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(secondPreview).toBeFocused()
})

test('preserves category, multi-tag, search, URL, and empty-state behavior', async ({ page }) => {
  const toolsCategory = page.getByRole('button', { name: /^工具 / })
  await toolsCategory.click()
  await page.getByRole('button', { name: /功能标签/ }).click()
  await page.getByRole('button', { name: /^白板 \d+$/ }).click()
  await page.getByRole('button', { name: /^代码工具 \d+$/ }).click()
  await page.getByRole('searchbox', { name: '搜索站点' }).fill('手绘风白板')

  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.locator('.results-toolbar strong')).toHaveText('2')
  const filterUrl = new URL(page.url())
  expect(filterUrl.searchParams.get('q')).toBe('手绘风白板')

  await page.reload({ waitUntil: 'networkidle' })
  await expect(toolsCategory).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^白板 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^代码工具 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(2)

  await page.getByRole('searchbox', { name: '搜索站点' }).fill('no-such-resource-masonry')
  await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toBeVisible()
  await expect(page.locator('.results-toolbar strong')).toHaveText('0')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('article')).toHaveCount(295)
})

test('uses three desktop columns, two tablet columns, and one mobile column without overflow', async ({ page }) => {
  for (const [width, expectedColumns] of [
    [1440, 3],
    [1024, 2],
    [390, 1],
    [320, 1],
  ]) {
    await page.setViewportSize({ width, height: 900 })
    const columnPositions = await page
      .getByRole('article')
      .evaluateAll((articles) => articles.map((article) => Math.round(article.getBoundingClientRect().x)))

    expect(new Set(columnPositions).size).toBe(expectedColumns)
    await expectNoHorizontalOverflow(page, width)

    if (width === 320) {
      const cardsFit = await page.getByRole('article').evaluateAll((articles) =>
        articles.every((article) => {
          const requiredText = [
            article.querySelector<HTMLElement>('h3'),
            article.querySelector<HTMLElement>('.site-domain'),
            article.querySelector<HTMLElement>('.site-description'),
            article.querySelector<HTMLElement>('.site-use-case p'),
            ...Array.from(article.querySelectorAll<HTMLElement>('.site-tags li')),
          ].filter((element): element is HTMLElement => element !== null)
          const bounds = article.getBoundingClientRect()
          const visitLink = article.querySelector<HTMLAnchorElement>('.visit-link')
          const linkBounds = visitLink?.getBoundingClientRect()

          return (
            requiredText.every(
              (element) =>
                element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1,
            ) &&
            Boolean(
              linkBounds &&
                linkBounds.left >= bounds.left - 1 &&
                linkBounds.right <= bounds.right + 1 &&
                linkBounds.top >= bounds.top - 1 &&
                linkBounds.bottom <= bounds.bottom + 1,
            )
          )
        }),
      )
      expect(cardsFit).toBe(true)
    }
  }
})

test('keeps card controls focused and reduces their motion when requested', async ({ page }) => {
  const firstCard = page.getByRole('article').first()
  const preview = firstCard.getByRole('button')
  const visitLink = firstCard.getByRole('link')

  await preview.focus()
  await page.keyboard.press('Tab')
  await expect(visitLink).toBeFocused()
  expect(await visitLink.evaluate((element) => element.matches(':focus-visible'))).toBe(true)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const transitionDuration = await firstCard.evaluate((card) => getComputedStyle(card).transitionDuration)
  expect(Number.parseFloat(transitionDuration)).toBeLessThanOrEqual(0.01)
})
