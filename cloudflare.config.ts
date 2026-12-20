import { bindings, defineConfig } from 'cf/config'
import { LOCAL_DATABASE_ID } from './scripts/local-d1.mjs'

/**
 * Worker names for the modes the app is built and deployed in. The mode is
 * selected with Vite's `--mode` flag (or `cf deploy --mode`), so development,
 * preview and production never point at the same Worker.
 */
const workerNames = {
  development: 'sparkdot-dev',
  preview: 'sparkdot-preview',
  production: 'sparkdot',
} as const

export default defineConfig((ctx) => {
  const mode = ctx.mode ?? 'production'
  const databaseId = mode === 'development' ? LOCAL_DATABASE_ID : process.env.SPARKDOT_D1_DATABASE_ID

  return {
    worker: {
      name: workerNames[mode as keyof typeof workerNames] ?? `sparkdot-${mode}`,
      compatibilityDate: '2026-12-08',
      compatibilityFlags: ['nodejs_compat'],
      entrypoint: './src/worker.ts',
      observability: { enabled: true },
      env: {
        CATALOG_DB: databaseId ? bindings.d1({ id: databaseId }) : undefined,
      },
    },
  }
})
