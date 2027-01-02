import { randomUUID } from 'node:crypto'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { matchedRoutes } from 'hono/route'
import { secureHeaders } from 'hono/secure-headers'
import { HttpProblem, PROBLEM_STATUS } from '@/core/http/problem'
import { DOUBLE_BOOKING, pgCode } from './db'
import type { Deps, Env } from './http'
import { agendaRoutes } from './routes/agenda'
import { patientRoutes } from './routes/patients'
import { reconciliationRoutes } from './routes/reconciliation'
import { sessionRoutes } from './routes/session'

const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry))

export function createApp(deps: Deps) {
  const app = new Hono<Env>()
  app.use(secureHeaders())

  app.use('/api/*', async (c, next) => {
    const requestId = randomUUID()
    const started = performance.now()
    c.set('requestId', requestId)
    await next()
    c.header('X-Request-Id', requestId)
    c.header('Cache-Control', 'no-store')
    // La ruta sin valores: ni identificadores ni lo que se buscó, que puede ser un nombre.
    if (deps.config.NODE_ENV !== 'test') {
      const route = matchedRoutes(c).findLast((r) => !r.path.includes('*'))?.path ?? 'desconocida'
      log({ requestId, method: c.req.method, route, status: c.res.status, ms: Math.round(performance.now() - started) })
    }
  })
  app.use('/api/*', bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ code: 'validation', message: 'El pedido es demasiado grande' }, 422),
  }))

  app.get('/api/health', async (c) => {
    await deps.pool.query('SELECT 1')
    return c.json({ status: 'ok' })
  })
  app.route('/api/v1', sessionRoutes(deps))
  for (const routes of [agendaRoutes(deps), patientRoutes(deps), reconciliationRoutes(deps)]) {
    app.route('/api/v1/organizations/:orgId', routes)
  }
  app.all('/api/*', (c) => c.json({ code: 'not_found', message: 'Esta función todavía no está disponible' }, 404))

  if (deps.config.STATIC_DIR) {
    const root = deps.config.STATIC_DIR
    app.use('*', serveStatic({ root }))
    // Las direcciones como /o/corvera/agenda las resuelve la aplicación.
    app.get('*', serveStatic({ root, path: 'index.html' }))
  }

  app.onError((error, c) => {
    if (error instanceof HttpProblem) return c.json(error.body, PROBLEM_STATUS[error.body.code])
    // Dos reservas chocaron en la base una y otra vez: hay que volver a mirar los horarios.
    if (pgCode(error) === DOUBLE_BOOKING) {
      return c.json({ code: 'slot_taken', message: 'Ese horario ya está ocupado', details: { alternatives: [] } }, 409)
    }
    // El mensaje de la base puede citar datos de la fila: se registra solo el código.
    log({ level: 'error', requestId: c.get('requestId'), error: error.name, code: pgCode(error), ...(!pgCode(error) && { message: error.message }) })
    return c.json({ code: 'server_error', message: 'Algo falló. Probá de nuevo.' }, 500)
  })
  return app
}
