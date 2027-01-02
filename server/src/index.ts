import { serve } from '@hono/node-server'
import { createApp } from './app'
import { localIdentity } from './auth/local'
import { supabaseIdentity } from './auth/supabase'
import { readConfig } from './config'
import { createPool } from './db'
import { createGoogleApi } from './google/api'
import { schedulerCheck } from './google/scheduler'
import { createCalendarSync } from './google/sync'
import { createVault } from './google/vault'
import { createStorage } from './storage'

const config = readConfig(process.env)
const pool = createPool(config.DATABASE_URL, config.DB_POOL_SIZE)
const identity =
  config.AUTH_PROVIDER === 'supabase'
    ? supabaseIdentity({ url: config.AUTH_URL!, apiKey: config.AUTH_API_KEY! })
    : localIdentity(config.AUTH_LOCAL_PASSWORD!)

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_KEY, GOOGLE_FAKE_URL, TASKS_CALLER, TASKS_AUDIENCE } = config
const calendar =
  GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_TOKEN_KEY
    ? createCalendarSync(
        pool,
        createGoogleApi({ clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, fakeUrl: GOOGLE_FAKE_URL }),
        createVault(GOOGLE_TOKEN_KEY),
      )
    : undefined
const isScheduler = TASKS_CALLER && TASKS_AUDIENCE ? schedulerCheck({ caller: TASKS_CALLER, audience: TASKS_AUDIENCE }) : undefined

const app = createApp({ pool, identity, config, storage: createStorage(config), calendar, isScheduler })
const server = serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
  console.log(`API lista en http://localhost:${port}`)
})

/** Termina los pedidos en curso antes de cerrar. */
const stop = () => server.close(() => void pool.end().then(() => process.exit(0)))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
