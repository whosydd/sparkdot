import { SparkIcon } from '../auth/brand-lockup'
import { resolveCategoryMetadata } from './category-metadata'
import { ArrowUpRightIcon, CategoryIcon } from './icons'
import type { Site } from './site'
import { SitePreview } from './site-preview'

export function SiteCard({ site, onPreview }: { site: Site; onPreview: () => void }) {
  const { tone, icon } = resolveCategoryMetadata(site.category)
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
          <CategoryIcon icon={icon} />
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
