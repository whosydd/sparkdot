import type { KeyboardEvent, TouchEvent } from 'react'
import { useMemo, useRef, useState } from 'react'
import { resolveCategoryMetadata } from './category-metadata'
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon } from './icons'
import type { Site } from './site'
import { SitePreview } from './site-preview'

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

export function FeaturedCarousel({ sites, onPreview }: { sites: Site[]; onPreview: (site: Site) => void }) {
  const featuredSites = useMemo(() => selectFeaturedSites(sites), [sites])
  const [activeIndex, setActiveIndex] = useState(0)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const activeResource = featuredSites[activeIndex]
  const categoryTone = resolveCategoryMetadata(activeResource.site.category).tone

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
        <SitePreview priority site={activeResource.site} onPreview={() => onPreview(activeResource.site)} />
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
