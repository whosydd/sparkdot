import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const localD1StateDirectory = process.env.SPARKDOT_D1_STATE_DIR
const devPublicBaseUrl = process.env.BETTER_AUTH_URL

export default defineConfig(({ command }) => ({
  define: {
    __SPARKDOT_DEV_PUBLIC_BASE_URL__: JSON.stringify(command === 'serve' ? (devPublicBaseUrl ?? '') : ''),
  },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      persistState: localD1StateDirectory ? { path: localD1StateDirectory } : true,
    }),
    tailwindcss(),
    tanstackStart(),
    react(),
  ],
}))
