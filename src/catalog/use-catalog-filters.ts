import { useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo } from 'react'
import { buildCategoryFacets, buildTagFacets, filterCatalogSites, type SearchState } from './filters'
import type { Site } from './site'

export function useCatalogFilters(sites: Site[]) {
  const search = useSearch({ from: '/' })
  const navigate = useNavigate({ from: '/' })
  const query = search.q ?? ''
  const activeCategory = search.category ?? ''
  const activeTags = search.tags ?? []

  const categories = useMemo(() => buildCategoryFacets(sites), [sites])
  const tagOptions = useMemo(() => buildTagFacets(sites), [sites])
  const filteredSites = useMemo(
    () => filterCatalogSites(sites, { query, category: activeCategory, tags: activeTags }),
    [sites, query, activeCategory, activeTags],
  )

  const updateSearch = (updates: Partial<SearchState>, replace = false) => {
    void navigate({
      search: (previous) => ({ ...previous, ...updates }),
      replace,
    })
  }

  const clearFilters = () => {
    updateSearch({ q: undefined, category: undefined, tags: undefined }, true)
  }

  const toggleTag = (tag: string) => {
    const nextTags = activeTags.includes(tag)
      ? activeTags.filter((activeTag) => activeTag !== tag)
      : [...activeTags, tag]
    updateSearch({ tags: nextTags.length ? nextTags : undefined })
  }

  const hasFilters = Boolean(query || activeCategory || activeTags.length)

  return {
    query,
    activeCategory,
    activeTags,
    categories,
    tagOptions,
    filteredSites,
    hasFilters,
    updateSearch,
    clearFilters,
    toggleTag,
  }
}
