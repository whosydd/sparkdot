import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { ALL_CATEGORY, getCategoryMetadata, resolveCategoryMetadata } from '../src/catalog/category-metadata'
import { buildCategoryFacets, buildTagFacets, filterCatalogSites, validateSearch } from '../src/catalog/filters'
import type { Site } from '../src/catalog/site'

const sites = JSON.parse(
  readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'data', 'sites.json'), 'utf8'),
) as Site[]

const sampleSites: Site[] = [
  {
    id: 'alpha',
    name: 'Alpha Studio',
    url: 'https://alpha.example',
    domain: 'alpha.example',
    category: '工具',
    description: '设计工具',
    useCase: '画流程图',
    tags: ['白板', '代码工具'],
    paid: false,
  },
  {
    id: 'beta',
    name: 'Beta Board',
    url: 'https://beta.example',
    domain: 'beta.example',
    category: '工具',
    description: '协作白板',
    useCase: '远程评审',
    tags: ['白板'],
    paid: true,
  },
  {
    id: 'gamma',
    name: 'Gamma Colors',
    url: 'https://gamma.example',
    domain: 'gamma.example',
    category: '配色',
    description: '色板工具',
    useCase: '整理品牌色',
    tags: ['色板'],
    paid: false,
  },
]

test('resolves metadata for every catalog category and falls back safely for unknown categories', () => {
  const categories = new Set(sites.map((site) => site.category))
  for (const category of categories) {
    const metadata = resolveCategoryMetadata(category)
    expect(metadata.purpose).not.toBe('浏览相关设计与开发资源')
    expect(metadata.tone).toBeGreaterThanOrEqual(0)
    expect(metadata.tone).toBeLessThanOrEqual(5)
    expect(metadata.icon).not.toBe('all')
  }

  expect(getCategoryMetadata(ALL_CATEGORY)).toEqual({
    purpose: '完整浏览所有设计与开发站点',
    tone: 0,
    icon: 'all',
    scene: 'components',
  })
  expect(resolveCategoryMetadata('未配置分类')).toEqual({
    purpose: '浏览相关设计与开发资源',
    tone: 0,
    icon: 'all',
    scene: 'components',
  })
  expect(resolveCategoryMetadata('toString')).toEqual(resolveCategoryMetadata('未配置分类'))
})

test('keeps search, category, and tag filter semantics across URL state and facets', () => {
  expect(validateSearch({ q: '配色', category: '配色', tags: '色板' })).toEqual({
    q: '配色',
    category: '配色',
    tags: ['色板'],
  })
  expect(validateSearch({ tags: ['白板', 1, '代码工具'] }).tags).toEqual(['白板', '代码工具'])

  expect(filterCatalogSites(sampleSites, { query: '', category: '工具', tags: [] }).map(({ id }) => id)).toEqual([
    'alpha',
    'beta',
  ])
  expect(
    filterCatalogSites(sampleSites, { query: '', category: '', tags: ['代码工具', '色板'] }).map(({ id }) => id),
  ).toEqual(['alpha', 'gamma'])
  expect(
    filterCatalogSites(sampleSites, { query: '  远程评审 ', category: '工具', tags: ['白板'] }).map(({ id }) => id),
  ).toEqual(['beta'])
  expect(
    filterCatalogSites(sampleSites, { query: 'ALPHA.EXAMPLE', category: '', tags: [] }).map(({ id }) => id),
  ).toEqual(['alpha'])
  expect(filterCatalogSites(sampleSites, { query: '', category: '工具', tags: ['色板'] })).toEqual([])

  const categoryFacets = buildCategoryFacets(sampleSites)
  expect(categoryFacets.map(({ name, count, purpose, tone }) => ({ name, count, purpose, tone }))).toEqual([
    { name: '工具', count: 2, purpose: '处理设计、图片与开发流程', tone: 3 },
    { name: '配色', count: 1, purpose: '挑选色板，快速建立视觉基调', tone: 3 },
  ])
  expect(buildTagFacets(sampleSites).map(({ tag, count }) => ({ tag, count }))).toEqual([
    { tag: '白板', count: 2 },
    { tag: '代码工具', count: 1 },
    { tag: '色板', count: 1 },
  ])
})
