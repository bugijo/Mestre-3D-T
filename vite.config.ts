import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

function normalizeBasePath(value?: string) {
  const raw = (value || '/').trim()
  if (!raw || raw === '/') return '/'
  return `/${raw.replace(/^\/+|\/+$/g, '')}/`
}

function resolveDefaultBasePath(explicitBase?: string) {
  if (explicitBase) {
    return explicitBase
  }

  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY) {
    const [, repoName] = process.env.GITHUB_REPOSITORY.split('/')
    if (repoName) {
      return `/${repoName}/`
    }
  }

  return '/'
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const base = normalizeBasePath(resolveDefaultBasePath(env.VITE_APP_BASE_PATH))

  return {
    base,
    plugins: [
      react(),
      ...(mode === 'mobile' ? [] : [VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['dossier-mark.svg', 'dossier-mark-192.png', 'dossier-mark-512.png', 'dossier-mark-maskable-512.png'],
        devOptions: {
          enabled: true,
        },
        manifest: {
          name: 'Dungeon Keeper — Mesa Presencial',
          short_name: 'Dungeon Keeper',
          description: 'Dossiê digital para sessões presenciais de RPG.',
          lang: 'pt-BR',
          theme_color: '#11100f',
          background_color: '#11100f',
          display: 'standalone',
          icons: [
            {
              src: 'dossier-mark-192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'dossier-mark-512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: 'dossier-mark-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
      })]),
    ],
    test: {
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
      exclude: ['.agent/**', 'node_modules/**', 'dist/**', 'tests/**', '**/*.spec.ts'],
      maxWorkers: 2,
      minWorkers: 1,
      coverage: {
        provider: 'v8',
        reportsDirectory: 'coverage',
        reporter: ['text', 'lcov', 'html'],
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/test/**',
          'src/**/*.test.{ts,tsx}',
          'src/**/*.d.ts',
          'src/main.tsx',
          'src/catalog/generatedCatalog.ts',
        ],
        thresholds: {
          lines: 50,
          functions: 40,
          branches: 35,
          statements: 47,
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      allowedHosts: true,
    },
    preview: {
      allowedHosts: true,
    },
  }
})
