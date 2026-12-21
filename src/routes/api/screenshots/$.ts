import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import { serveScreenshot, type ScreenshotRuntimeEnv } from '../../../server/screenshots.server'

export const Route = createFileRoute('/api/screenshots/$')({
  server: {
    handlers: {
      GET: async ({ params }) => serveScreenshot(params._splat, env as unknown as ScreenshotRuntimeEnv),
    },
  },
})
