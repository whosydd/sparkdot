import { type CategoryIconName, type CategoryTone, resolveCategoryMetadata } from './category-metadata'
import type { Site } from './site'

export type SearchState = {
  q?: string
  category?: string
  tags?: string[]
}

export type CatalogFilterState = {
  query: string
  category: string
  tags: string[]
}

export type CategoryFacet = {
  name: string
  count: number
  purpose: string
  tone: CategoryTone
  icon: CategoryIconName
  share: number
  relativeSize: number
}

export type TagFacet = {
  tag: string
  count: number
}

export const validateSearch = (search: Record<string, unknown>): SearchState => ({
  q: typeof search.q === 'string' ? search.q : undefined,
  category: typeof search.category === 'string' ? search.category : undefined,
  tags: Array.isArray(search.tags)
    ? search.tags.filter((tag): tag is string => typeof tag === 'string')
    : typeof search.tags === 'string'
      ? [search.tags]
      : undefined,
})

export const filterCatalogSites = (sites: Site[], filters: CatalogFilterState): Site[] => {
  const needle = filters.query.trim().toLocaleLowerCase('zh-CN')
  return sites.filter((site) => {
    if (filters.category && site.category !== filters.category) return false
    if (filters.tags.length && !filters.tags.some((tag) => site.tags.includes(tag))) return false
    if (!needle) return true
    const searchableText = [site.name, site.domain, site.category, site.description, site.useCase, ...site.tags]
      .join(' ')
      .toLocaleLowerCase('zh-CN')
    return searchableText.includes(needle)
  })
}

export const buildCategoryFacets = (sites: Site[]): CategoryFacet[] => {
  const counts = new Map<string, number>()
  for (const site of sites) {
    counts.set(site.category, (counts.get(site.category) ?? 0) + 1)
  }
  const largestCategory = Math.max(...counts.values())
  return [...counts.entries()].map(([name, count]) => {
    const metadata = resolveCategoryMetadata(name)
    return {
      name,
      count,
      purpose: metadata.purpose,
      tone: metadata.tone,
      icon: metadata.icon,
      share: Math.round((count / sites.length) * 100),
      relativeSize: Math.max(5, (count / largestCategory) * 100),
    }
  })
}

export const buildTagFacets = (sites: Site[]): TagFacet[] => {
  const counts = new Map<string, number>()
  for (const site of sites) {
    for (const tag of site.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((first, second) => second.count - first.count || first.tag.localeCompare(second.tag, 'zh-CN'))
}
