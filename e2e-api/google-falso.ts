import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Hace de Google para conectar un calendario, solo para pruebas: consentimiento, permisos y eventos con las reglas que
 * usa la API (identificador único, versiones, borrados). No reemplaza la prueba con el servicio real.
 */
export interface FakeEvent {
  id: string
  etag: string
  status: string
  summary?: string
  description?: string
  start?: { dateTime: string }
  end?: { dateTime: string }
  [field: string]: unknown
}

const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created'
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

async function read(request: IncomingMessage): Promise<string> {
  let text = ''
  for await (const chunk of request) text += chunk
  return text
}

export async function startFakeGoogle(port = 0, accounts: string[] = []) {
  const codes = new Map<string, { email: string; challenge: string; returnTo: string; scope: string }>()
  const refresh = new Map<string, string>()
  const access = new Map<string, string>()
  const calendars = new Map<string, { owner: string; summary: string; events: Map<string, FakeEvent> }>()
  /** `fail` decide si una llamada a eventos falla; `lose` la aplica pero corta antes de responder. */
  const state: { calls: string[]; revoked: number; fail?: (call: string) => { status: number; reason: string } | undefined; lose?: (call: string) => boolean } =
    { calls: [], revoked: 0 }

  /** Como si la persona hubiera aceptado con esa cuenta. */
  const consent = (email: string, url: string, scope = `openid email ${CALENDAR_SCOPE}`) => {
    const params = new URL(url).searchParams
    const code = randomUUID()
    codes.set(code, { email, scope, challenge: params.get('code_challenge')!, returnTo: params.get('redirect_uri')! })
    return { code, state: params.get('state')! }
  }
  const withdraw = () => refresh.clear()

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost')
    const json = (status: number, body?: unknown) =>
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body))
    const error = (status: number, reason: string) => json(status, { error: { code: status, errors: [{ reason }] } })
    void (async () => {
      if (url.pathname === '/auth') {
        const back = (params: Record<string, string>) => escape(`${url.searchParams.get('redirect_uri')}?${new URLSearchParams(params)}`)
        return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
          `<h1>Google de prueba</h1>${accounts.map((a) => `<p><a href="${back(consent(a, url.href))}">${escape(a)}</a></p>`).join('')}
           <p><a href="${back({ error: 'access_denied', state: url.searchParams.get('state')! })}">Cancelar</a></p>`)
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(await read(request))
        const email = (() => {
          if (form.get('grant_type') === 'refresh_token') return refresh.get(form.get('refresh_token')!)
          const entry = codes.get(form.get('code')!)
          codes.delete(form.get('code')!)
          const challenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64url')
          return entry?.challenge === challenge && entry.returnTo === form.get('redirect_uri') ? entry : undefined
        })()
        if (!email) return json(400, { error: 'invalid_grant' })
        const token = randomUUID()
        const owner = typeof email === 'string' ? email : email.email
        access.set(token, owner)
        if (typeof email === 'string') return json(200, { access_token: token, expires_in: 3599 })
        const lasting = randomUUID()
        refresh.set(lasting, owner)
        const claims = Buffer.from(JSON.stringify({ sub: `google:${owner}`, email: owner })).toString('base64url')
        return json(200, { access_token: token, refresh_token: lasting, scope: email.scope, id_token: `e30.${claims}.` })
      }
      if (url.pathname === '/revoke') {
        refresh.delete(new URLSearchParams(await read(request)).get('token')!)
        state.revoked += 1
        return json(200, {})
      }
      const owner = access.get((request.headers.authorization ?? '').replace('Bearer ', ''))
      if (!owner) return error(401, 'authError')
      const [, calendarId, events, eventId] = /^\/calendar\/v3\/calendars(?:\/([^/]+)(\/events)?(?:\/([^/]+))?)?$/.exec(url.pathname) ?? []
      const text = await read(request)
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      if (!calendarId) {
        const id = `${randomUUID()}@group.calendar.google.com`
        calendars.set(id, { owner, summary: String(body.summary), events: new Map() })
        return json(200, { id })
      }
      const calendar = calendars.get(decodeURIComponent(calendarId))
      if (!calendar || calendar.owner !== owner) return error(404, 'notFound')
      if (!events) return json(200, { id: calendarId, summary: calendar.summary })

      const call = `${request.method}`
      state.calls.push(call)
      const failure = state.fail?.(call)
      if (failure) return error(failure.status, failure.reason)
      const done = (status: number, reply?: unknown) => (state.lose?.(call) ? request.socket.destroy() : json(status, reply))
      const save = (event: FakeEvent) => {
        const saved = { ...event, etag: `"${randomUUID()}"` }
        calendar.events.set(saved.id, saved)
        return saved
      }
      if (request.method === 'POST') {
        const id = String(body.id)
        if (!/^[a-v0-9]{5,1024}$/.test(id)) return error(400, 'invalid')
        if (calendar.events.has(id)) return error(409, 'duplicate')
        return done(200, save({ status: 'confirmed', ...body, id, etag: '' }))
      }
      const event = calendar.events.get(eventId ?? '')
      if (!event) return error(404, 'notFound')
      if (request.method === 'GET') return json(200, event)
      if (request.method === 'DELETE') {
        if (event.status === 'cancelled') return error(410, 'deleted')
        save({ ...event, status: 'cancelled' })
        return done(204)
      }
      if (request.headers['if-match'] && request.headers['if-match'] !== event.etag) return error(412, 'conditionNotMet')
      return done(200, save({ ...event, ...body, id: event.id }))
    })()
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`, state, calendars, consent, withdraw,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

// Ejecutado directamente, queda escuchando para las pruebas en el navegador.
if (process.argv[2] === 'servir') {
  const { url } = await startFakeGoogle(Number(process.argv[3]), ['consultorio.prueba@example.com'])
  console.log(`Google falso en ${url}`)
}
