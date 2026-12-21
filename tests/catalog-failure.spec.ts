import { expect, test } from '@playwright/test'
import { resetIsolatedLocalD1, runLocalD1Sql } from './helpers/local-d1'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
})

test('shows a clear failure state when the Catalog source is unavailable and recovers on refresh', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  await expect(page.getByRole('article')).toHaveCount(295)

  let sitesTableRenamed = false
  try {
    await runLocalD1Sql('ALTER TABLE sites RENAME TO sites_unavailable')
    sitesTableRenamed = true

    await page.reload({ waitUntil: 'networkidle' })

    const failure = page.getByRole('alert')
    await expect(failure).toBeVisible()
    await expect(failure.getByRole('heading', { name: '资源库暂时无法加载' })).toBeVisible()
    await expect(failure).toContainText('服务暂时不可用')
    await expect(failure).toContainText('并没有被清空')
    const retryButton = failure.getByRole('button', { name: '刷新重试' })
    await expect(retryButton).toBeVisible()
    await expect(page.getByText('0 个已收录站点')).toHaveCount(0)
    await expect(page.getByText('0 个精选站点')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toHaveCount(0)
    await expect(page.getByRole('searchbox', { name: '搜索站点' })).toHaveCount(0)

    await runLocalD1Sql('ALTER TABLE sites_unavailable RENAME TO sites')
    sitesTableRenamed = false
    await retryButton.click()

    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('article')).toHaveCount(295)
    await expect(page.getByText('295 个已收录站点')).toBeVisible()
  } finally {
    if (sitesTableRenamed) {
      await runLocalD1Sql('ALTER TABLE sites_unavailable RENAME TO sites')
    }
    resetIsolatedLocalD1()
  }
})

test('shows the failure state instead of an empty Catalog when D1 has no Sites', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })
  await expect(page.getByRole('article')).toHaveCount(295)

  try {
    await runLocalD1Sql('DELETE FROM sites')

    await page.reload({ waitUntil: 'networkidle' })

    const failure = page.getByRole('alert')
    await expect(failure).toBeVisible()
    await expect(failure.getByRole('heading', { name: '资源库暂时无法加载' })).toBeVisible()
    await expect(page.getByText('0 个已收录站点')).toHaveCount(0)
    await expect(page.getByText('0 个精选站点')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toHaveCount(0)
  } finally {
    resetIsolatedLocalD1()
  }

  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('article')).toHaveCount(295)
  await expect(page.getByText('295 个已收录站点')).toBeVisible()
})
