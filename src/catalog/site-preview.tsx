import { useEffect, useRef, useState } from 'react'
import { resolveCategoryMetadata } from './category-metadata'
import { CategoryPreviewScene } from './category-preview-scenes'
import { EyeIcon } from './icons'
import type { Site } from './site'

export function SitePreview({
  site,
  onPreview,
  priority = false,
}: {
  site: Site
  onPreview: () => void
  priority?: boolean
}) {
  const [screenshotFailed, setScreenshotFailed] = useState(false)
  const screenshotRef = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const screenshot = screenshotRef.current
    if (screenshot?.complete && screenshot.naturalWidth === 0) setScreenshotFailed(true)
  }, [])

  const variation = [...site.id].reduce((total, char) => total + char.charCodeAt(0), 0) % 3
  const scene = resolveCategoryMetadata(site.category).scene
  const screenshotUrl = `/api/screenshots/${site.id.split('/').map(encodeURIComponent).join('/')}`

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
                <CategoryPreviewScene scene={scene} />
              </div>
            </>
          ) : (
            <>
              <img
                ref={screenshotRef}
                className="site-screenshot"
                src={screenshotUrl}
                alt=""
                width={700}
                height={600}
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : undefined}
                decoding="async"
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
