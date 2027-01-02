import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// VITE_BASE permite publicar en una subcarpeta (por ejemplo, GitHub Pages).
const base = process.env.VITE_BASE ?? '/'
// Sin esta variable se compila la demo, que no necesita servidor.
const isDemo = process.env.VITE_API_MODE !== 'http'
const proxy = isDemo ? undefined : { '/api': process.env.API_URL ?? 'http://localhost:8787' }

export default defineConfig({
  base,
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy },
  preview: { proxy },
  plugins: [
    react(),
    !isDemo && { name: 'titulo', transformIndexHtml: (html: string) => html.replace(' · Demo', '') },
    VitePWA({
      // «prompt»: una versión nueva nunca recarga la pantalla en medio de una reserva.
      registerType: 'prompt',
      includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Solo el juego de caracteres latino; el resto no se usa en la interfaz.
        globIgnores: ['**/*{cyrillic,greek,vietnamese}*'],
      },
      manifest: {
        name: isDemo ? 'Dra. Patricia Corvera (demo)' : 'Dra. Patricia Corvera',
        short_name: 'Corvera',
        description: isDemo ? 'Demostración con datos ficticios' : 'Agenda y pacientes',
        lang: 'es',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#F8F7F4',
        theme_color: '#F8F7F4',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 15_000,
  },
})
