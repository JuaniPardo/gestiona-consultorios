import { defineConfig, devices } from '@playwright/test'

const PORT = process.env.PORT ?? '8787'
/** La misma API y la misma base, con un Supabase falso que ofrece el ingreso con Google. */
const GOOGLE_PORT = 8788
const FAKE_PORT = 8789
/** Un Google falso para conectar el calendario. */
const CALENDAR_PORT = 8790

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
      command: `node --experimental-strip-types e2e-api/google-falso.ts servir ${CALENDAR_PORT}`,
      url: `http://localhost:${CALENDAR_PORT}/auth?redirect_uri=x&state=x`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run start:api',
      env: {
        GOOGLE_CLIENT_ID: 'cliente', GOOGLE_CLIENT_SECRET: 'secreto', GOOGLE_TOKEN_KEY: Buffer.alloc(32, 1).toString('base64'),
        GOOGLE_FAKE_URL: `http://localhost:${CALENDAR_PORT}`,
      },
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
