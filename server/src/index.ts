import { serve } from '@hono/node-server'
import { createApp } from './app'
import { localIdentity } from './auth/local'
import { supabaseIdentity } from './auth/supabase'
import { readConfig } from './config'
import { createPool } from './db'
import { createStorage } from './storage'

const config = readConfig(process.env)
const pool = createPool(config.DATABASE_URL, config.DB_POOL_SIZE)
const identity =
  config.AUTH_PROVIDER === 'supabase'
    ? supabaseIdentity({ url: config.AUTH_URL!, apiKey: config.AUTH_API_KEY! })
    : localIdentity(config.AUTH_LOCAL_PASSWORD!)

const server = serve({ fetch: createApp({ pool, identity, config, storage: createStorage(config) }).fetch, port: config.PORT }, ({ port }) => {
  console.log(`API lista en http://localhost:${port}`)
})

/** Termina los pedidos en curso antes de cerrar. */
const stop = () => server.close(() => void pool.end().then(() => process.exit(0)))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
