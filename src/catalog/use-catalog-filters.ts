import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildCategoryFacets, buildTagFacets, filterCatalogSites, type SearchState } from './filters'
import type { Site } from './site'

const SEARCH_DEBOUNCE_MS = 200

export function useCatalogFilters(sites: Site[]) {
  const search = useSearch({ from: '/' })
  const navigate = useNavigate({ from: '/' })
  const query = search.q ?? ''
  const activeCategory = search.category ?? ''
  const activeTags = search.tags ?? []
  const [searchInput, setSearchInput] = useState(query)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestedQueryRef = useRef<string | null>(null)

  const categories = useMemo(() => buildCategoryFacets(sites), [sites])
  const tagOptions = useMemo(() => buildTagFacets(sites), [sites])
  const filteredSites = useMemo(
    () => filterCatalogSites(sites, { query, category: activeCategory, tags: activeTags }),
    [sites, query, activeCategory, activeTags],
  )

  const cancelPendingSearch = () => {
    if (searchTimerRef.current === null) return
    clearTimeout(searchTimerRef.current)
    searchTimerRef.current = null
  }

  useEffect(() => {
    if (requestedQueryRef.current === query) {
      requestedQueryRef.current = null
      return
    }
    requestedQueryRef.current = null
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
    setSearchInput(query)
  }, [query])

  useEffect(
    () => () => {
      if (searchTimerRef.current !== null) clearTimeout(searchTimerRef.current)
    },
    [],
  )

  const updateSearch = (updates: Partial<SearchState>, replace = false) => {
    void navigate({
      search: (previous) => ({ ...previous, ...updates }),
      replace,
    })
  }

  const commitSearch = (value: string) => {
    requestedQueryRef.current = value
    updateSearch({ q: value || undefined }, true)
  }

  const updateSearchInput = (value: string) => {
    setSearchInput(value)
    cancelPendingSearch()
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      if (value !== query) commitSearch(value)
    }, SEARCH_DEBOUNCE_MS)
  }

  const clearSearch = () => {
    cancelPendingSearch()
    setSearchInput('')
    if (query) {
      requestedQueryRef.current = ''
      updateSearch({ q: undefined }, true)
    }
  }

  const clearFilters = () => {
    cancelPendingSearch()
    setSearchInput('')
    requestedQueryRef.current = ''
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
    searchInput,
    activeCategory,
    activeTags,
    categories,
    tagOptions,
    filteredSites,
    hasFilters,
    updateSearch,
    updateSearchInput,
    clearSearch,
    clearFilters,
    toggleTag,
  }
}
