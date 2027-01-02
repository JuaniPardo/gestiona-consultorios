import { defineConfig, devices } from '@playwright/test'

const PORT = process.env.PORT ?? '8787'
/** La misma API y la misma base, con un Supabase falso que ofrece el ingreso con Google. */
const GOOGLE_PORT = 8788
const FAKE_PORT = 8789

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
  webServer: [
    {
      command: 'npm run start:api',
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `node --experimental-strip-types e2e-api/supabase-falso.ts servir ${FAKE_PORT}`,
      url: `http://localhost:${FAKE_PORT}/auth/v1/settings`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run start:api',
      env: {
        PORT: String(GOOGLE_PORT), AUTH_PROVIDER: 'supabase', AUTH_URL: `http://localhost:${FAKE_PORT}/auth/v1`, AUTH_API_KEY: 'publicable',
      },
      url: `http://localhost:${GOOGLE_PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
    },
  ],
})
