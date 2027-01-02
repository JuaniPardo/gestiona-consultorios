import { defineConfig, devices } from '@playwright/test'

const PORT = process.env.PORT ?? '8787'

/** La app con la API real y una base recién cargada con los ejemplos. Ver docs/backend/desarrollo.md. */
export default defineConfig({
  testDir: 'e2e-api',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    actionTimeout: 10_000,
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-BO',
    timezoneId: 'Europe/Madrid',
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'npm run start:api',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
  },
})
