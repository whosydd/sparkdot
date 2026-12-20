import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ALL_CATEGORY, getCategoryMetadata } from '../catalog/category-metadata'
import { FeaturedCarousel } from '../catalog/featured-carousel'
import { validateSearch } from '../catalog/filters'
import { ArrowDownIcon, CategoryIcon, ChevronIcon, CloseIcon, SearchIcon } from '../catalog/icons'
import { LivePreviewDialog } from '../catalog/live-preview-dialog'
import type { Site } from '../catalog/site'
import { SiteCard } from '../catalog/site-card'
import { useCatalogFilters } from '../catalog/use-catalog-filters'
import mobileFiltersCss from '../mobile-filters.css?url'
import { ReloadAction, StatusPage } from '../route-status'
import { getCatalog } from '../server/catalog.functions'
import { getPublicBaseUrl } from '../server/site-meta.functions'
import { SiteFooter, SiteHeader } from '../site-chrome'
import { HOME_DESCRIPTION, HOME_TITLE } from '../site-meta'

type CatalogState = { status: 'available'; sites: Site[] } | { status: 'unavailable' }
type CatalogLoaderData = { catalog: CatalogState; publicBaseUrl: string | null }

const SHARE_IMAGE_PATH = '/og-image.png'
const SHARE_IMAGE_WIDTH = 1200
const SHARE_IMAGE_HEIGHT = 630

function buildHomeMeta(publicBaseUrl: string | null) {
  const shareImageUrl = publicBaseUrl ? `${publicBaseUrl}${SHARE_IMAGE_PATH}` : SHARE_IMAGE_PATH
  return [
    { title: HOME_TITLE },
    { name: 'description', content: HOME_DESCRIPTION },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: 'SparkDot' },
    { property: 'og:locale', content: 'zh_CN' },
    { property: 'og:title', content: HOME_TITLE },
    { property: 'og:description', content: HOME_DESCRIPTION },
    ...(publicBaseUrl ? [{ property: 'og:url', content: `${publicBaseUrl}/` }] : []),
    { property: 'og:image', content: shareImageUrl },
    { property: 'og:image:width', content: String(SHARE_IMAGE_WIDTH) },
    { property: 'og:image:height', content: String(SHARE_IMAGE_HEIGHT) },
    { property: 'og:image:alt', content: HOME_TITLE },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: HOME_TITLE },
    { name: 'twitter:description', content: HOME_DESCRIPTION },
    { name: 'twitter:image', content: shareImageUrl },
  ]
}

export const Route = createFileRoute('/')({
  validateSearch,
  loader: async (): Promise<CatalogLoaderData> => {
    const publicBaseUrl = await getPublicBaseUrl()
    try {
      return { catalog: { status: 'available', sites: await getCatalog() }, publicBaseUrl }
    } catch (error) {
      console.error('Catalog unavailable', error)
      return { catalog: { status: 'unavailable' }, publicBaseUrl }
    }
  },
  head: ({ loaderData }) => {
    const publicBaseUrl = loaderData?.publicBaseUrl ?? null
    return {
      meta: buildHomeMeta(publicBaseUrl),
      links: [
        { rel: 'stylesheet', href: mobileFiltersCss },
        ...(publicBaseUrl ? [{ rel: 'canonical', href: `${publicBaseUrl}/` }] : []),
      ],
    }
  },
  component: LibraryPage,
})

function LibraryPage() {
  const { catalog } = Route.useLoaderData()
  if (catalog.status === 'unavailable') return <CatalogUnavailable />
  return <LibraryCatalog sites={catalog.sites} />
}

function CatalogUnavailable() {
  return (
    <StatusPage
      role="alert"
      kicker="CATALOG UNAVAILABLE"
      title="资源库暂时无法加载"
      description="服务暂时不可用，资源库并没有被清空。请稍后刷新页面重试。"
      actions={<ReloadAction />}
    />
  )
}

function LibraryCatalog({ sites }: { sites: Site[] }) {
  const {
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
  } = useCatalogFilters(sites)
  const [showAllTags, setShowAllTags] = useState(() => activeTags.length > 0)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [previewSite, setPreviewSite] = useState<Site | null>(null)
  const mobileTagDialogRef = useRef<HTMLDialogElement>(null)
  const tagToggleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 720px)')
    const updateViewport = () => setIsMobileViewport(mediaQuery.matches)
    updateViewport()
    mediaQuery.addEventListener('change', updateViewport)
    return () => mediaQuery.removeEventListener('change', updateViewport)
  }, [])

  useEffect(() => {
    const dialog = mobileTagDialogRef.current
    if (!dialog) return
    if (isMobileViewport && showAllTags && !dialog.open) dialog.showModal()
    else if ((!isMobileViewport || !showAllTags) && dialog.open) dialog.close()
  }, [isMobileViewport, showAllTags])

  const allCategoryMetadata = getCategoryMetadata(ALL_CATEGORY)
  const tagsExpanded = showAllTags
  const renderTagOptions = () =>
    tagOptions.map(({ tag, count }) => (
      <button
        className={`tag-chip ${activeTags.includes(tag) ? 'is-selected' : ''}`}
        key={tag}
        type="button"
        aria-pressed={activeTags.includes(tag)}
        onClick={() => toggleTag(tag)}
      >
        {tag}
        <span>{count}</span>
      </button>
    ))

  const renderCategoryOptions = () => (
    <>
      <button
        className={`category-map-card category-map-all ${!activeCategory ? 'is-active' : ''}`}
        type="button"
        aria-pressed={!activeCategory}
        onClick={() => updateSearch({ category: undefined })}
      >
        <span className="category-map-icon">
          <CategoryIcon icon={allCategoryMetadata.icon} />
        </span>
        <span className="category-map-copy">
          <span className="category-map-name">{ALL_CATEGORY}</span>
          <span className="category-map-purpose">{allCategoryMetadata.purpose}</span>
        </span>
        <span className="category-map-count">{sites.length}</span>
      </button>
      {categories.map((category) => (
        <button
          className={`category-map-card tone-${category.tone} ${activeCategory === category.name ? 'is-active' : ''}`}
          type="button"
          aria-pressed={activeCategory === category.name}
          key={category.name}
          onClick={() => updateSearch({ category: activeCategory === category.name ? undefined : category.name })}
        >
          <span className="category-map-icon">
            <CategoryIcon icon={category.icon} />
          </span>
          <span className="category-map-copy">
            <span className="category-map-name">{category.name}</span>
            <span className="category-map-purpose">{category.purpose}</span>
          </span>
          <span className="category-map-count">{category.count}</span>
          <span className="category-map-meter">
            <i style={{ width: `${category.relativeSize}%` }} />
          </span>
        </button>
      ))}
    </>
  )

  return (
    <div className="app-shell">
      <SiteHeader>
        <a className="header-jump" href="#directory">
          探索资源库 <ArrowDownIcon />
        </a>
        <div className="header-count">
          <span className="live-dot" />
          {sites.length} 个精选站点
        </div>
      </SiteHeader>

      <main>
        {!hasFilters && <FeaturedCarousel onPreview={setPreviewSite} sites={sites} />}

        <section className="directory" id="directory" aria-labelledby="directory-title">
          <div className="directory-heading page-width">
            <div>
              <p className="section-kicker">
                SPARKDOT <span>/ WORKSPACE</span>
              </p>
              <h1 id="directory-title">
                资源库<span className="heading-dot">.</span>
              </h1>
            </div>
            <div className="workspace-summary">
              <span className="workspace-status">
                <i />
                灵感工作区
              </span>
              <span className="workspace-summary-divider" />
              <span>{sites.length} 个已收录站点</span>
            </div>
          </div>

          <div className="library-workspace page-width">
            <aside className="library-sidebar" aria-label="资源分类与筛选">
              <section className="category-overview" aria-labelledby="category-overview-title">
                <div className="category-overview-heading">
                  <div>
                    <p className="filter-label">
                      资源地图 <span>/ CATEGORIES</span>
                    </p>
                    <h2 id="category-overview-title">按用途浏览</h2>
                  </div>
                  <span className="sidebar-count">{categories.length}</span>
                </div>
                {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the filter DOM contract */}
                <div className="category-map desktop-category-map" role="group" aria-label="按用途筛选站点">
                  {renderCategoryOptions()}
                </div>
              </section>

              <div className="tag-filter-section">
                <div className="tag-filter-header">
                  <button
                    ref={tagToggleRef}
                    className={`tag-toggle ${tagsExpanded ? 'is-open' : ''}`}
                    type="button"
                    aria-label={activeTags.length ? `功能标签，已选 ${activeTags.length} 项` : '功能标签'}
                    aria-expanded={tagsExpanded}
                    aria-controls={isMobileViewport ? 'mobile-feature-tag-options' : 'feature-tag-options'}
                    onClick={() => setShowAllTags((isOpen) => !isOpen)}
                  >
                    <span className="tag-toggle-icon" aria-hidden="true">
                      #
                    </span>
                    功能标签
                    {activeTags.length > 0 && <span className="selected-count">{activeTags.length}</span>}
                    <ChevronIcon />
                  </button>
                  {activeTags.length > 0 && (
                    <button
                      className="clear-tags"
                      type="button"
                      aria-label="清除已选功能标签"
                      onClick={() => updateSearch({ tags: undefined })}
                    >
                      清除
                    </button>
                  )}
                </div>
                {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the filter DOM contract */}
                <div
                  className="tag-list desktop-tag-list"
                  id="feature-tag-options"
                  role="group"
                  aria-label="按功能标签筛选"
                  hidden={!tagsExpanded}
                >
                  {renderTagOptions()}
                </div>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: native dialog closes on Escape; click only dismisses the backdrop */}
                <dialog
                  ref={mobileTagDialogRef}
                  className="mobile-tag-dialog"
                  aria-labelledby="mobile-tag-dialog-title"
                  onClick={(event) => {
                    if (event.target === event.currentTarget) event.currentTarget.close()
                  }}
                  onClose={() => {
                    setShowAllTags(false)
                    tagToggleRef.current?.focus()
                  }}
                >
                  <div className="mobile-tag-sheet">
                    <header className="mobile-tag-sheet-header">
                      <div>
                        <p className="eyebrow">FILTER RESOURCES</p>
                        <h2 id="mobile-tag-dialog-title">筛选功能标签</h2>
                      </div>
                      <button
                        type="button"
                        aria-label="关闭功能标签筛选"
                        onClick={() => mobileTagDialogRef.current?.close()}
                      >
                        <CloseIcon />
                      </button>
                    </header>
                    {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the mobile filter DOM contract */}
                    <div
                      className="tag-list mobile-tag-options"
                      id="mobile-feature-tag-options"
                      role="group"
                      aria-label="按功能标签筛选"
                    >
                      {renderTagOptions()}
                    </div>
                    <footer className="mobile-tag-sheet-footer">
                      <button
                        type="button"
                        className="mobile-tag-clear"
                        onClick={() => updateSearch({ tags: undefined })}
                      >
                        清除
                      </button>
                      <form method="dialog">
                        <button className="mobile-tag-apply" type="submit">
                          显示 {filteredSites.length} 个资源
                        </button>
                      </form>
                    </footer>
                  </div>
                </dialog>
              </div>
            </aside>

            <div className="mobile-category-nav">
              {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the mobile filter DOM contract */}
              <div className="category-map" role="group" aria-label="按用途筛选站点">
                {renderCategoryOptions()}
              </div>
            </div>

            <section className="library-controls" aria-label="搜索和结果状态">
              <div className="canvas-toolbar">
                <div className="search-wrap">
                  <SearchIcon />
                  <input
                    aria-label="搜索站点"
                    autoComplete="off"
                    onChange={(event) => updateSearch({ q: event.currentTarget.value || undefined }, true)}
                    placeholder="搜索站点、功能或用途…"
                    type="search"
                    value={query}
                  />
                  {query && (
                    <button
                      className="clear-search"
                      type="button"
                      aria-label="清除搜索"
                      onClick={() => updateSearch({ q: undefined }, true)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                  <span className="search-hint" aria-hidden="true">
                    <SearchIcon />
                  </span>
                </div>
              </div>

              <div className="results-toolbar" role="status" aria-label="资源筛选结果">
                <p>
                  <span className="canvas-view-dot" />
                  {hasFilters ? '筛选结果' : ALL_CATEGORY} <strong>{filteredSites.length}</strong>
                </p>
                {hasFilters && (
                  <button className="reset-button" type="button" onClick={clearFilters}>
                    清除所有筛选 <CloseIcon />
                  </button>
                )}
              </div>
              {activeTags.length > 0 && (
                // biome-ignore lint/a11y/useSemanticElements: existing group role keeps the selected-tag list semantics
                <div className="mobile-active-tags" role="group" aria-label="已选功能标签">
                  {activeTags.map((tag) => (
                    <button key={tag} type="button" aria-label={`移除标签：${tag}`} onClick={() => toggleTag(tag)}>
                      {tag}
                      <CloseIcon />
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="library-canvas" aria-label="资源浏览画布">
              {filteredSites.length > 0 ? (
                <ul className="site-grid">
                  {filteredSites.map((site) => (
                    <li className="site-grid-item" key={site.id}>
                      <SiteCard site={site} onPreview={() => setPreviewSite(site)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-state">
                  <span className="empty-icon">
                    <SearchIcon />
                  </span>
                  <h3>还没有找到匹配的资源</h3>
                  <p>试试其他关键词，或清除筛选条件看看全部站点。</p>
                  <button className="empty-reset" type="button" onClick={clearFilters}>
                    清除筛选
                  </button>
                </div>
              )}
            </section>
          </div>
        </section>
      </main>

      {previewSite && <LivePreviewDialog site={previewSite} onClose={() => setPreviewSite(null)} />}
      <SiteFooter>
        <span className="footer-count">
          {sites.length} SITES · {categories.length} CATEGORIES
        </span>
      </SiteFooter>
    </div>
  )
}
