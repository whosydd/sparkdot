import { Link, type ErrorComponentProps } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import { reportClientError } from './client-errors'
import { SiteFooter, SiteHeader } from './site-chrome'

export function StatusPage({
  kicker,
  title,
  description,
  role,
  actions,
}: {
  kicker: string
  title: string
  description: string
  role?: 'alert'
  actions: ReactNode
}) {
  return (
    <div className="app-shell status-page-shell">
      <SiteHeader />
      <main className="status-page page-width">
        <section className="status-page-panel" role={role} aria-labelledby="status-page-title">
          <span className="status-page-icon" aria-hidden="true">
            <AlertIcon />
          </span>
          <p className="section-kicker">{kicker}</p>
          <h1 id="status-page-title">{title}</h1>
          <p>{description}</p>
          <div className="status-page-actions">{actions}</div>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}

export function ReloadAction() {
  return (
    <button className="status-page-action" type="button" onClick={() => window.location.reload()}>
      刷新重试
    </button>
  )
}

export function NotFoundPage() {
  return (
    <StatusPage
      kicker="404 / PAGE MISSING"
      title="页面不存在"
      description="你访问的地址不存在或已被移动。返回资源库，继续浏览精选站点。"
      actions={
        <Link className="status-page-action" to="/">
          返回资源库
        </Link>
      }
    />
  )
}

export function RouteErrorPage({ error }: ErrorComponentProps) {
  useEffect(() => {
    reportClientError(error, 'route-error')
  }, [error])

  return (
    <StatusPage
      role="alert"
      kicker="PAGE UNAVAILABLE"
      title="页面暂时无法加载"
      description="页面遇到了意外问题，请稍后刷新页面重试。"
      actions={
        <>
          <ReloadAction />
          <Link className="status-page-action status-page-action-secondary" to="/">
            返回资源库
          </Link>
        </>
      }
    />
  )
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 7.5v5.5m0 3.5v.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}
