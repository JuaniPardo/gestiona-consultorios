import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
const iphone = devices['iPhone 15']
const macbook = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }

/**
 * Recorridos de la guía en los dos tamaños de uso. Safari se aproxima con WebKit,
 * que no reemplaza la prueba en los equipos reales.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    actionTimeout: 10_000,
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-BO',
    // Otra zona a propósito: la agenda usa la del consultorio, no la del equipo.
    timezoneId: 'Europe/Madrid',
    // El service worker de la app instalada no interviene en estos recorridos.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'iphone-webkit', use: { ...iphone } },
    { name: 'macbook-webkit', use: { browserName: 'webkit', ...macbook } },
    { name: 'iphone-chromium', use: { ...iphone, browserName: 'chromium', defaultBrowserType: 'chromium' } },
    { name: 'macbook-chromium', use: { browserName: 'chromium', ...macbook } },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
