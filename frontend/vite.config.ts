import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Let open visits finish with the assets they were loaded with. The next launch takes the installed update.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.ico', 'icon-192.svg', 'icon-512.svg'],
      manifest: {
        name: 'CURIEL - Sistema de Inspecciones Tecnicas',
        short_name: 'CURIEL',
        description: 'Plataforma SaaS para inspecciones tecnicas de edificaciones',
        theme_color: '#1a237e',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: 'icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          },
          {
            src: 'icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,webp,svg,woff2}'],
        globIgnores: ['**/pdf.worker-*', '**/telemetry-*.js', 'runtime-env.js', 'test.html'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/assets(?:\/|$)/, /\/[^/]+\.[^/]+$/],
        // Archivo público de configuración, no se guardan respuestas de la API.
        runtimeCaching: [{
          urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/runtime-env.js',
          handler: 'NetworkFirst',
          options: { cacheName: 'curiel-runtime-config', networkTimeoutSeconds: 3, cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 1 } },
        }],
        cleanupOutdatedCaches: true,
        // The first installation can protect the open visit without forcing a reload.
        // Updates still wait for old tabs to close; skipWaiting remains off.
        clientsClaim: true,
      },
      devOptions: {
        enabled: false,
      }
    })
  ],
  server: {
    port: 5173,
    strictPort: false,
    host: true,
  },
  build: {
    sourcemap: process.env.NODE_ENV !== 'production',
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks: (id) => id.includes('/node_modules/@sentry/') ? 'telemetry' : undefined,
      },
    },
  },
})
