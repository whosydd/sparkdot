import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import appCss from '../styles.css?url'
import figmaCss from '../figma-workspace.css?url'
import featuredCarouselCss from '../featured-carousel.css?url'
import mobileCatalogCss from '../mobile-catalog.css?url'
import mobilePreviewCss from '../mobile-preview.css?url'
import authCss from '../auth.css?url'
import { readCachedSession, SessionProvider, writeCachedSession } from '../auth/session'
import { installClientErrorReporting } from '../client-errors'
import { NotFoundPage, RouteErrorPage } from '../route-status'
import { getSession } from '../server/auth.functions'
import { HOME_DESCRIPTION, HOME_TITLE } from '../site-meta'

export const Route = createRootRoute({
  beforeLoad: async () => {
    const cached = readCachedSession()
    if (cached.hit) return { session: cached.session }
    const session = await getSession()
    writeCachedSession(session)
    return { session }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: HOME_TITLE },
      {
        name: 'description',
        content: HOME_DESCRIPTION,
      },
      { name: 'theme-color', content: '#000000' },
    ],
    links: [
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
      { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/site.webmanifest' },
      { rel: 'stylesheet', href: appCss },
      { rel: 'stylesheet', href: figmaCss },
      { rel: 'stylesheet', href: featuredCarouselCss },
      { rel: 'stylesheet', href: mobileCatalogCss },
      { rel: 'stylesheet', href: mobilePreviewCss },
      { rel: 'stylesheet', href: authCss },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
})

function RootDocument({ children }: { children: ReactNode }) {
  const { session = null } = Route.useRouteContext()
  useEffect(() => installClientErrorReporting(), [])

  return (
    <html lang="zh-CN">
      <head>
        <HeadContent />
      </head>
      <body>
        <SessionProvider initialSession={session}>{children}</SessionProvider>
        <Scripts />
      </body>
    </html>
  )
}
