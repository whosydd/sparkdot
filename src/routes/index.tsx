import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, TouchEvent } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import mobileFiltersCss from '../mobile-filters.css?url'
import { SparkIcon } from '../auth/brand-lockup'
import type { Site } from '../catalog/site'
import { ReloadAction, StatusPage } from '../route-status'
import { getCatalog } from '../server/catalog.functions'
import { getPublicBaseUrl } from '../server/site-meta.functions'
import { SiteFooter, SiteHeader } from '../site-chrome'
import { HOME_DESCRIPTION, HOME_TITLE } from '../site-meta'

type SearchState = {
  q?: string
  category?: string
  tags?: string[]
}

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

const featuredSelections = [
  {
    siteId: 'shadcn/ui-7e0a26e411',
    caption: '从可复制组件起步，把基础界面搭成自己的系统。',
  },
  {
    siteId: 'realtime-colors-0c098cc28f',
    caption: '把色板放进真实界面，快速检查配色的气质。',
  },
  {
    siteId: 'spline-cf201dfc9a',
    caption: '用可交互的 3D 场景，为页面添一点空间感。',
  },
  {
    siteId: 'mobbin-45d698f630',
    caption: '浏览真实产品界面，收集值得参考的设计细节。',
  },
] satisfies Array<{ siteId: Site['id']; caption: string }>

const selectFeaturedSites = (sites: Site[]) =>
  featuredSelections.flatMap((selection) => {
    const site = sites.find(({ id }) => id === selection.siteId)
    return site ? [{ site, caption: selection.caption }] : []
  })

const categoryPurposes: Record<string, string> = {
  组件与区块: '找可复用的界面组件与页面区块',
  'AI 界面': '搭建聊天、Agent 与 AI 产品界面',
  动效与交互: '添加转场、微交互和滚动效果',
  配色: '挑选色板，快速建立视觉基调',
  字体与排版: '寻找字体、字阶与排版参考',
  '图标 / 插画 / 图片 / 3D': '获取图标、插画、图片和 3D 素材',
  背景与纹理: '生成背景图案、纹理与渐变',
  灵感画廊与对标: '浏览真实网站和产品界面案例',
  模板与脚手架: '从模板或项目起手架快速开始',
  工具: '处理设计、图片与开发流程',
  'AI 设计提示词与规范': '把设计参考转成提示词和规范',
}

const validateSearch = (search: Record<string, unknown>): SearchState => ({
  q: typeof search.q === 'string' ? search.q : undefined,
  category: typeof search.category === 'string' ? search.category : undefined,
  tags: Array.isArray(search.tags)
    ? search.tags.filter((tag): tag is string => typeof tag === 'string')
    : typeof search.tags === 'string'
      ? [search.tags]
      : undefined,
})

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
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/' })
  const [showAllTags, setShowAllTags] = useState(() => (search.tags?.length ?? 0) > 0)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [previewSite, setPreviewSite] = useState<Site | null>(null)
  const mobileTagDialogRef = useRef<HTMLDialogElement>(null)
  const tagToggleRef = useRef<HTMLButtonElement>(null)
  const query = search.q ?? ''
  const activeCategory = search.category ?? ''
  const activeTags = search.tags ?? []
  const featuredSites = useMemo(() => selectFeaturedSites(sites), [sites])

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

  const updateSearch = (updates: Partial<SearchState>, replace = false) => {
    void navigate({
      search: (previous) => ({ ...previous, ...updates }),
      replace,
    })
  }

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const site of sites) {
      counts.set(site.category, (counts.get(site.category) ?? 0) + 1)
    }
    const largestCategory = Math.max(...counts.values())
    return [...counts.entries()].map(([name, count], tone) => ({
      name,
      count,
      purpose: categoryPurposes[name] ?? '浏览相关设计与开发资源',
      tone: tone % 6,
      share: Math.round((count / sites.length) * 100),
      relativeSize: Math.max(5, (count / largestCategory) * 100),
    }))
  }, [sites])

  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const site of sites) {
      for (const tag of site.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts.entries()].sort(
      ([tagA, countA], [tagB, countB]) => countB - countA || tagA.localeCompare(tagB, 'zh-CN'),
    )
  }, [sites])

  const filteredSites = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('zh-CN')
    return sites.filter((site) => {
      if (activeCategory && site.category !== activeCategory) return false
      if (activeTags.length && !activeTags.some((tag) => site.tags.includes(tag))) return false
      if (!needle) return true
      const searchableText = [site.name, site.domain, site.category, site.description, site.useCase, ...site.tags]
        .join(' ')
        .toLocaleLowerCase('zh-CN')
      return searchableText.includes(needle)
    })
  }, [sites, activeCategory, activeTags, query])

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
  const tagsExpanded = showAllTags
  const renderTagOptions = () =>
    tagOptions.map(([tag, count]) => (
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
          <CategoryIcon category="全部资源" />
        </span>
        <span className="category-map-copy">
          <span className="category-map-name">全部资源</span>
          <span className="category-map-purpose">完整浏览所有设计与开发站点</span>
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
            <CategoryIcon category={category.name} />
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
        {!hasFilters && (
          <FeaturedCarousel onPreview={setPreviewSite} categories={categories} featuredSites={featuredSites} />
        )}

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
                  {hasFilters ? '筛选结果' : '全部资源'} <strong>{filteredSites.length}</strong>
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
                  {filteredSites.map((site) => {
                    const category = categories.find((item) => item.name === site.category)
                    return (
                      <li className="site-grid-item" key={site.id}>
                        <SiteCard site={site} tone={category?.tone ?? 0} onPreview={() => setPreviewSite(site)} />
                      </li>
                    )
                  })}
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

function FeaturedCarousel({
  onPreview,
  categories,
  featuredSites,
}: {
  onPreview: (site: Site) => void
  categories: Array<{ name: string; tone: number }>
  featuredSites: Array<{ site: Site; caption: string }>
}) {
  const [activeIndex, setActiveIndex] = useState(0)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const activeResource = featuredSites[activeIndex]
  const categoryTone = categories.find(({ name }) => name === activeResource.site.category)?.tone ?? 0

  const showResource = (index: number) => {
    setActiveIndex((index + featuredSites.length) % featuredSites.length)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      showResource(activeIndex + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      showResource(activeIndex - 1)
    }
  }

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    const touch = event.changedTouches[0]
    touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null
  }

  const handleTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStart.current
    const touch = event.changedTouches[0]
    touchStart.current = null
    if (!start || !touch) return

    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY)) return
    showResource(activeIndex + (deltaX < 0 ? 1 : -1))
  }

  return (
    <section
      className="featured-carousel page-width"
      aria-label="精选资源轮播"
      aria-roledescription="轮播"
      onKeyDown={handleKeyDown}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchStart.current = null
      }}
    >
      <div className="featured-carousel-heading">
        <div>
          <p className="featured-eyebrow">CURATED FOR CREATORS</p>
          <h2>
            本周精选<span>.</span>
          </h2>
        </div>
        <span className="featured-count">
          {String(activeIndex + 1).padStart(2, '0')} / {String(featuredSites.length).padStart(2, '0')}
        </span>
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: carousel slide group role is part of the tested carousel contract */}
      <div
        key={activeResource.site.id}
        className="featured-slide"
        role="group"
        aria-roledescription="幻灯片"
        aria-label={`第 ${activeIndex + 1} 项：${activeResource.site.name}`}
        aria-live="polite"
      >
        <SitePreview site={activeResource.site} onPreview={() => onPreview(activeResource.site)} />
        <div className="featured-copy">
          <span className={`featured-category tone-${categoryTone}`}>{activeResource.site.category}</span>
          <h3>{activeResource.site.name}</h3>
          <p>{activeResource.caption}</p>
          <button
            className="featured-preview-link"
            type="button"
            aria-label={`在预览中打开 ${activeResource.site.name}`}
            onClick={() => onPreview(activeResource.site)}
          >
            预览原站 <ArrowUpRightIcon />
          </button>
        </div>
      </div>

      <div className="featured-carousel-controls">
        {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the carousel navigation semantics */}
        <div className="featured-arrow-controls" role="group" aria-label="轮播导航">
          <button type="button" aria-label="上一个精选资源" onClick={() => showResource(activeIndex - 1)}>
            <ArrowLeftIcon />
          </button>
          <button type="button" aria-label="下一个精选资源" onClick={() => showResource(activeIndex + 1)}>
            <ArrowRightIcon />
          </button>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: existing group role keeps the carousel pagination semantics */}
        <div className="featured-pagination" role="group" aria-label="选择精选资源">
          {featuredSites.map(({ site }) => (
            <button
              key={site.id}
              type="button"
              aria-label={`显示精选资源：${site.name}`}
              aria-pressed={site.id === activeResource.site.id}
              onClick={() => showResource(featuredSites.findIndex((resource) => resource.site.id === site.id))}
            >
              <span aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

function SiteCard({ site, tone, onPreview }: { site: Site; tone: number; onPreview: () => void }) {
  return (
    <article className={`site-card tone-${tone}`}>
      <SitePreview site={site} onPreview={onPreview} />
      <div className="card-topline">
        <span className="site-category-label">{site.category}</span>
        {site.paid && (
          <span className="paid-label">
            <span>↗</span> 付费功能
          </span>
        )}
      </div>
      <div className="site-identity">
        <span className="site-category-icon" aria-hidden="true">
          <CategoryIcon category={site.category} />
        </span>
        <div className="site-title-wrap">
          <h3>{site.name}</h3>
          <span className="site-domain">{site.domain}</span>
        </div>
      </div>
      <p className="site-description">{site.description}</p>
      <div className="site-use-case">
        <span className="use-case-symbol" aria-hidden="true">
          <SparkIcon />
        </span>
        <div className="use-case-copy">
          <span className="use-case-label">适用场景</span>
          <p>{site.useCase}</p>
        </div>
      </div>
      <div className="site-card-bottom">
        <ul className="site-tags" aria-label="功能标签">
          {site.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
        <a
          className="visit-link"
          href={site.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`打开 ${site.name} 网站`}
        >
          打开网站 <ArrowUpRightIcon />
        </a>
      </div>
    </article>
  )
}

function SitePreview({ site, onPreview }: { site: Site; onPreview: () => void }) {
  const [screenshotFailed, setScreenshotFailed] = useState(false)
  const screenshotRef = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const screenshot = screenshotRef.current
    if (screenshot?.complete && screenshot.naturalWidth === 0) setScreenshotFailed(true)
  }, [])

  const sceneByCategory: Record<string, string> = {
    组件与区块: 'components',
    'AI 界面': 'ai',
    动效与交互: 'motion',
    配色: 'colors',
    字体与排版: 'type',
    '图标 / 插画 / 图片 / 3D': 'gallery',
    背景与纹理: 'texture',
    灵感画廊与对标: 'inspiration',
    模板与脚手架: 'template',
    工具: 'tools',
    'AI 设计提示词与规范': 'prompt',
  }
  const variation = [...site.id].reduce((total, char) => total + char.charCodeAt(0), 0) % 3
  const scene = sceneByCategory[site.category] ?? 'components'
  const screenshotUrl = `https://image.thum.io/get/width/700/crop/600/noanimate/${site.url}`

  return (
    <div className={`site-preview preview-${scene} variation-${variation}`}>
      {/* biome-ignore lint/a11y/useSemanticElements: custom preview trigger keeps its button role and keyboard handler */}
      <div
        className="preview-trigger"
        role="button"
        tabIndex={0}
        onClick={onPreview}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onPreview()
          }
        }}
        aria-label={`点击查看 ${site.name} 原始网站预览`}
      >
        <div className="preview-visual" aria-hidden="true">
          {screenshotFailed ? (
            <>
              <div className="preview-browser-bar">
                <span className="preview-browser-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="preview-address">{site.domain}</span>
                <span className="preview-label">页面示意</span>
              </div>
              <div className="preview-canvas">
                {scene === 'components' && <ComponentsScene />}
                {scene === 'ai' && <AiScene />}
                {scene === 'motion' && <MotionScene />}
                {scene === 'colors' && <ColorsScene />}
                {scene === 'type' && <TypeScene />}
                {scene === 'gallery' && <GalleryScene />}
                {scene === 'texture' && <TextureScene />}
                {scene === 'inspiration' && <InspirationScene />}
                {scene === 'template' && <TemplateScene />}
                {scene === 'tools' && <ToolsScene />}
                {scene === 'prompt' && <PromptScene />}
              </div>
            </>
          ) : (
            <>
              <img
                ref={screenshotRef}
                className="site-screenshot"
                src={screenshotUrl}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setScreenshotFailed(true)}
              />
              <span className="screenshot-source">原站截图</span>
            </>
          )}
        </div>
        <span className="preview-dim-mask" aria-hidden="true" />
        <span className="preview-open-button">
          <EyeIcon /> <span>预览原站</span>
        </span>
      </div>
    </div>
  )
}

function ComponentsScene() {
  return (
    <div className="scene-layout components-layout">
      <div className="scene-sidebar">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="component-workspace">
        <div className="scene-heading-line" />
        <div className="component-demo-row">
          <span className="demo-button" />
          <span className="demo-button demo-button-soft" />
          <span className="demo-switch" />
        </div>
        <div className="component-cards">
          <i />
          <i />
          <i />
        </div>
        <div className="scene-footer-lines">
          <i />
          <i />
        </div>
      </div>
    </div>
  )
}

function AiScene() {
  return (
    <div className="scene-layout ai-layout">
      <div className="ai-chat">
        <span className="ai-title-line" />
        <span className="ai-user-bubble" />
        <span className="ai-answer-line" />
        <span className="ai-answer-line short" />
        <span className="ai-tool-pill" />
      </div>
      <div className="ai-orb">
        <i />
        <b />
      </div>
    </div>
  )
}

function MotionScene() {
  return (
    <div className="motion-layout">
      <div className="motion-orbit orbit-a">
        <i />
      </div>
      <div className="motion-orbit orbit-b">
        <i />
      </div>
      <span className="motion-cube cube-a" />
      <span className="motion-cube cube-b" />
      <span className="motion-caption" />
    </div>
  )
}

function ColorsScene() {
  return (
    <div className="colors-layout">
      <div className="palette-heading">
        <i />
        <span />
        <span />
      </div>
      <div className="palette-swatches">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="palette-meta">
        <span />
        <span />
        <span />
      </div>
      <div className="palette-large-swatches">
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function TypeScene() {
  return (
    <div className="type-layout">
      <div className="type-copy">
        <span className="type-overline" />
        <strong>Aa</strong>
        <span className="type-baseline" />
        <span className="type-baseline short" />
      </div>
      <div className="type-specimen">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function GalleryScene() {
  return (
    <div className="gallery-layout">
      <div className="gallery-feature">
        <i />
        <span />
        <b />
      </div>
      <div className="gallery-tiles">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function TextureScene() {
  return (
    <div className="texture-layout">
      <div className="texture-art">
        <i />
        <b />
        <span />
      </div>
      <div className="texture-swatches">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function InspirationScene() {
  return (
    <div className="inspiration-layout">
      <div className="inspiration-nav">
        <i />
        <span />
        <span />
        <span />
        <b />
      </div>
      <div className="inspiration-hero">
        <div>
          <i />
          <b />
          <span />
          <span />
        </div>
        <i className="inspiration-image" />
      </div>
    </div>
  )
}

function TemplateScene() {
  return (
    <div className="template-layout">
      <div className="template-nav">
        <i />
        <span />
        <span />
        <span />
        <b />
      </div>
      <div className="template-hero">
        <span />
        <strong />
        <i />
        <b />
      </div>
      <div className="template-cards">
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function ToolsScene() {
  return (
    <div className="tools-layout">
      <div className="tools-controls">
        <span />
        <i />
        <span />
        <i />
        <span />
        <i />
      </div>
      <div className="tools-canvas">
        <div className="tools-art">
          <i />
          <b />
          <span />
        </div>
        <div className="tools-swatch-row">
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  )
}

function PromptScene() {
  return (
    <div className="prompt-layout">
      <div className="prompt-editor">
        <span />
        <i />
        <i />
        <i />
        <b />
        <i />
        <i />
        <i />
        <span />
      </div>
      <div className="prompt-result">
        <div />
        <span />
        <span />
        <b />
      </div>
    </div>
  )
}

function LivePreviewDialog({ site, onClose }: { site: Site; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native dialog closes on Escape; click only dismisses the backdrop
    <dialog
      className="live-preview-dialog"
      ref={dialogRef}
      aria-label={`${site.name} 原始网页预览`}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
    >
      <div className="live-preview-shell">
        <header className="live-preview-header">
          <div className="live-preview-title">
            <span className="live-preview-icon">
              <EyeIcon />
            </span>
            <div>
              <strong>{site.name}</strong>
              <span>{site.domain}</span>
            </div>
          </div>
          <div className="live-preview-actions">
            <a href={site.url} target="_blank" rel="noreferrer">
              新标签打开 <ArrowUpRightIcon />
            </a>
            <button type="button" aria-label="关闭网页预览" onClick={() => dialogRef.current?.close()}>
              <CloseIcon />
            </button>
          </div>
        </header>
        <p className="live-preview-notice" role="status">
          正在预览原始网站。部分网站会禁止内嵌；若页面空白或无法连接，请选择“新标签打开”。
        </p>
        <div className="live-preview-frame-wrap">
          <iframe
            src={site.url}
            title={`${site.name} 原始网站`}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          />
        </div>
      </div>
    </dialog>
  )
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M2.1 10s2.8-5 7.9-5 7.9 5 7.9 5-2.8 5-7.9 5-7.9-5-7.9-5Z" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="2.2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function CategoryIcon({ category }: { category: string }) {
  const drawings = {
    全部资源: (
      <>
        <rect x="4" y="4" width="9" height="9" rx="2" />
        <rect x="19" y="4" width="9" height="9" rx="2" />
        <rect x="4" y="19" width="9" height="9" rx="2" />
        <rect x="19" y="19" width="9" height="9" rx="2" />
      </>
    ),
    组件与区块: (
      <>
        <rect x="3.5" y="4" width="11" height="10" rx="2" />
        <rect x="17.5" y="4" width="11" height="6" rx="2" />
        <rect x="17.5" y="13" width="11" height="15" rx="2" />
        <rect x="3.5" y="17" width="11" height="11" rx="2" />
      </>
    ),
    'AI 界面': (
      <>
        <path d="M5 6.5h16a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z" />
        <path d="m13 9 .8 2.2L16 12l-2.2.8L13 15l-.8-2.2L10 12l2.2-.8L13 9Z" />
      </>
    ),
    动效与交互: (
      <>
        <path d="M4 22c3.5-10 9-14 19-14" />
        <circle cx="5" cy="22" r="2" />
        <circle cx="22" cy="8" r="3" />
        <path d="m17 5 4-3m0 0v4m0-4h-4" />
      </>
    ),
    配色: (
      <>
        <circle cx="9" cy="10" r="5" />
        <circle cx="21" cy="10" r="5" />
        <circle cx="15" cy="21" r="5" />
        <path d="M7 10h4m8 0h4m-10 11h4" />
      </>
    ),
    字体与排版: (
      <>
        <path d="M4 26 12 5l8 21M7 18h10" />
        <path d="M22 13v13m0-9c1-2 5-2 6 0m-6 4c1-2 5-2 6 0" />
      </>
    ),
    '图标 / 插画 / 图片 / 3D': (
      <>
        <rect x="3" y="4" width="26" height="24" rx="4" />
        <circle cx="11" cy="12" r="2.5" />
        <path d="m5 25 8-8 5 5 4-4 5 5" />
      </>
    ),
    背景与纹理: (
      <>
        <rect x="3" y="3" width="26" height="26" rx="4" />
        <path d="M3 12h26M3 21h26M12 3v26M21 3v26" />
        <circle cx="12" cy="12" r="2" />
      </>
    ),
    灵感画廊与对标: (
      <>
        <rect x="3" y="4" width="26" height="24" rx="4" />
        <path d="M3 10h26" />
        <circle cx="7" cy="7" r=".7" fill="currentColor" />
        <circle cx="10" cy="7" r=".7" fill="currentColor" />
        <path d="m16 14 1.4 3.1 3.1 1.4-3.1 1.4L16 23l-1.4-3.1-3.1-1.4 3.1-1.4L16 14Z" />
      </>
    ),
    模板与脚手架: (
      <>
        <rect x="5" y="7" width="20" height="19" rx="3" />
        <path d="M9 4h15a3 3 0 0 1 3 3v15M10 13h10M10 18h7" />
      </>
    ),
    工具: (
      <>
        <path d="M5 7h22M5 16h22M5 25h22" />
        <circle cx="12" cy="7" r="3" fill="#171910" />
        <circle cx="21" cy="16" r="3" fill="#171910" />
        <circle cx="10" cy="25" r="3" fill="#171910" />
      </>
    ),
    'AI 设计提示词与规范': (
      <>
        <path d="M5 7h12M5 13h8M5 19h11M5 25h7" />
        <path d="m23 5 1.6 4.4L29 11l-4.4 1.6L23 17l-1.6-4.4L17 11l4.4-1.6L23 5Z" />
      </>
    ),
  }
  const drawing = drawings[category as keyof typeof drawings] ?? drawings['全部资源']
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {drawing}
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
      <path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function ArrowLeftIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M12.5 8h-9m0 0L7 4.5M3.5 8 7 11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ArrowRightIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8h9m0 0L9 4.5M12.5 8 9 11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ArrowDownIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.5v10m0 0 3.5-3.5M8 12.5 4.5 9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ArrowUpRightIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 11.5 11.5 4.5m0 0H5m6.5-.5v6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
