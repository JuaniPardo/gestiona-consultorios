import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { startFakeGoogle, type FakeEvent } from '../../e2e-api/google-falso'
import { createGoogleApi } from '../src/google/api'
import { schedulerCheck } from '../src/google/scheduler'
import { createCalendarSync, eventIdOf } from '../src/google/sync'
import { createVault } from '../src/google/vault'
import { addPatient, admin, as, at, call, createOrganization, newKey, pool, withDeps, type Member, type TestOrganization } from './harness'

const google = await startFakeGoogle()
afterAll(() => google.close())
const calendar = createCalendarSync(
  pool, createGoogleApi({ clientId: 'cliente', clientSecret: 'secreto', fakeUrl: google.url }), createVault(randomBytes(32).toString('base64')),
)
const api = withDeps({ calendar, isScheduler: async (token) => token === 'programador' })
const RETURN = 'https://app.prueba.test/conexion/google-calendar'

let org: TestOrganization
let titular: Member
let recepcion: Member
let email: string
let service: string

beforeEach(async () => {
  google.state.calls = []
  google.state.fail = google.state.lose = undefined
  org = await createOrganization('Corvera')
  titular = await org.member('titular', ['OWNER', 'DOCTOR'])
  recepcion = await org.member('recepcion', ['RECEPTIONIST'])
  service = await org.service('Toxina botulínica')
  email = `${org.slug}@example.com`
})

const req = (method: string, path: string, body?: unknown, member = titular, cookie?: string) =>
  api(method, org.path(path), { token: member.token, body, cookie, ...(method === 'POST' && { key: newKey() }) })

async function connect({ account = email, scope, profile = 'reduced' }: { account?: string; scope?: string; profile?: string } = {}) {
  const start = await req('POST', '/calendar-connection/start', { returnTo: RETURN, profile })
  expect(start.status).toBe(200)
  const back = google.consent(account, start.body.url, scope)
  const cookie = start.cookie!.split(';')[0]!
  return { start, back, cookie, reply: await req('POST', '/calendar-connection', back, titular, cookie) }
}
const sync = () => req('POST', '/calendar-connection/sync', undefined, recepcion)
const own = () => [...google.calendars.values()].filter((c) => c.owner === email)
const events = (): FakeEvent[] => own().flatMap((c) => [...c.events.values()])
const live = () => events().filter((e) => e.status === 'confirmed')
const book = async (extra: Record<string, unknown> = {}, time = '10:00') => {
  const reply = await req('POST', '/appointments', {
    professionalId: titular.professionalId, start: at(time), end: at(time.replace(':00', ':30')), originalText: 'María Botox', ...extra,
  }, recepcion)
  expect(reply.status).toBe(201)
  return reply.body
}
const maria = () => addPatient(org, recepcion.token, { firstName: 'María', lastName: 'Fernández', phone: '70012345' })
const syncOf = async (id: string) => (await req('GET', `/appointments?from=${at('00:00')}&to=${at('23:00')}&includeCancelled=true`)).body
  .find((a: { id: string }) => a.id === id)?.sync
/** Deja vencer la espera entre reintentos. */
const retryNow = () => admin.query('UPDATE google_event_links SET next_attempt_at = NULL WHERE organization_id = $1', [org.id])

describe('conectar', () => {
  it('sin configurar no se ofrece, y nada menciona a Google', async () => {
    const client = as(org, titular)
    expect((await client.get('/calendar-connection')).body).toEqual({ available: false, hasAgenda: true })
    expect((await client.post('/calendar-connection/start', { returnTo: RETURN, profile: 'reduced' })).status).toBe(503)
    expect((await book()).sync).toBeUndefined()
  })

  it('pide solo el permiso de calendarios propios y crea uno', async () => {
    const { start, reply } = await connect()
    const url = new URL(start.body.url)
    expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/calendar.app.created')
    expect(start.cookie).toMatch(/HttpOnly/)
    expect(reply.body.connection).toMatchObject({ status: 'connected', email, calendarName: 'Turnos · Corvera', profile: 'reduced', pending: 0 })
    expect(own()).toHaveLength(1)
  })

  it('no vale sin la cookie, con otro aviso, para otra persona, ni dos veces', async () => {
    const { back, cookie } = await connect()
    expect((await req('POST', '/calendar-connection', back, titular)).status).toBe(422)
    expect((await req('POST', '/calendar-connection', { ...back, state: 'otro' }, titular, cookie)).status).toBe(422)
    expect((await req('POST', '/calendar-connection', back, titular, cookie)).status).toBe(422)
    const other = await org.member('otra', ['OWNER', 'DOCTOR'])
    expect((await req('POST', '/calendar-connection', back, other, cookie)).status).toBe(422)
  })

  it('no conecta si no aceptó el permiso del calendario', async () => {
    const { reply } = await connect({ scope: 'openid email' })
    expect(reply.status).toBe(422)
    expect((await req('GET', '/calendar-connection')).body.connection).toBeUndefined()
  })

  it('solo la titular la ve y la cambia; quien no tiene agenda no conecta', async () => {
    const doctor = await org.member('medica', ['DOCTOR'])
    const start = { returnTo: RETURN, profile: 'reduced' }
    for (const person of [recepcion, doctor]) {
      expect((await req('GET', '/calendar-connection', undefined, person)).status).toBe(403)
      expect((await req('POST', '/calendar-connection/start', start, person)).status).toBe(403)
      expect((await req('DELETE', '/calendar-connection', undefined, person)).status).toBe(403)
    }
    const owner = await org.member('socia', ['OWNER'])
    expect((await req('POST', '/calendar-connection/start', start, owner)).status).toBe(422)
    const elsewhere = await createOrganization('Otra')
    expect((await api('POST', elsewhere.path('/calendar-connection/sync'), { token: titular.token })).status).toBe(403)
  })

  it('guarda el permiso cifrado y la API no puede leerlo', async () => {
    await connect()
    const { rows } = await admin.query('SELECT refresh_token FROM google_connections WHERE organization_id = $1', [org.id])
    expect(rows[0].refresh_token.length).toBeGreaterThan(40)
    expect(rows[0].refresh_token.toString()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/)
    const { rows: grants } = await admin.query(
      "SELECT has_column_privilege('app_api', 'app.google_connections', 'refresh_token', 'SELECT') AS api, has_column_privilege('app_worker', 'app.google_connections', 'refresh_token', 'SELECT') AS worker",
    )
    expect(grants[0]).toEqual({ api: false, worker: true })
  })
})

describe('copiar los turnos', () => {
  it('muestra nombre e inicial, con enlace, sin servicio, teléfono ni lo anotado', async () => {
    await connect()
    const patient = await maria()
    const saved = await book({ patientId: patient.id, serviceId: service, administrativeNote: 'Viene con la hermana' })
    expect(saved.sync).toBe('pending')
    expect((await sync()).status).toBe(204)
    expect(live()).toHaveLength(1)
    expect(live()[0]).toMatchObject({
      id: eventIdOf(saved.id), summary: 'María F. · Pendiente', start: { dateTime: at('10:00') }, end: { dateTime: at('10:30') }, visibility: 'private',
    })
    expect(live()[0]!.description).toContain(`https://app.prueba.test/o/${org.slug}/agenda?fecha=2030-01-08&turno=${saved.id}`)
    expect(JSON.stringify(live())).not.toMatch(/botox|toxina|70012345|Fernández|hermana/i)
    expect(await syncOf(saved.id)).toBe('synced')
  })

  it('un turno sin paciente elegida no muestra lo anotado', async () => {
    await connect()
    await book()
    await sync()
    expect(live().map((e) => e.summary)).toEqual(['Turno reservado'])
  })

  it('manda lo que ya estaba agendado, no lo que ya pasó ni los bloqueos', async () => {
    await book()
    await admin.query(
      `INSERT INTO appointments (organization_id, professional_id, starts_at, ends_at, original_text, kind) VALUES
       ($1, $2, now() - interval '2 days', now() - interval '47 hours', 'Pasado', 'appointment'), ($1, $2, $3, $4, 'Bloqueo', 'block')`,
      [org.id, titular.professionalId, at('12:00'), at('13:00')],
    )
    expect((await connect()).reply.body.connection.pending).toBe(1)
    await sync()
    expect(live()).toHaveLength(1)
  })

  it('mover, renombrar, cancelar y reactivar actúan sobre el mismo evento', async () => {
    await connect()
    const patient = await maria()
    let a = await book({ patientId: patient.id, serviceId: service })
    await sync()
    const patch = async (body: object) => (a = (await req('PATCH', `/appointments/${a.id}`, { version: a.version, acceptWarnings: true, ...body })).body)
    await patch({ start: at('15:00'), end: at('15:30'), confirmation: 'confirmed' })
    await sync()
    expect(live()).toMatchObject([{ start: { dateTime: at('15:00') }, summary: 'María F. · Confirmada' }])
    await req('PATCH', `/patients/${patient.id}`, { version: patient.version, firstName: 'Mariana', lastName: 'Fernández', phone: '70012345' })
    await sync()
    expect(live()[0]!.summary).toMatch(/^Mariana F\./)
    await patch({ attention: 'cancelled' })
    await sync()
    expect(live()).toEqual([])
    expect(await syncOf(a.id)).toBeUndefined()
    await patch({ attention: 'scheduled' })
    await sync()
    expect(events()).toHaveLength(1)
    expect(live()).toHaveLength(1)
  })

  it('respeta lo que ella anotó en el evento y no escribe si no cambió nada visible', async () => {
    await connect()
    const a = await book()
    await sync()
    const store = own()[0]!.events
    store.set(eventIdOf(a.id), { ...live()[0]!, description: `Traer llaves\n\n${live()[0]!.description}`, etag: '"suya"', colorId: '5' })
    google.state.calls = []
    const noted = (await req('PATCH', `/appointments/${a.id}`, { version: a.version, administrativeNote: 'Interna' })).body
    await sync()
    expect(google.state.calls).toEqual(['GET'])
    await req('PATCH', `/appointments/${a.id}`, { version: noted.version, start: at('16:00'), end: at('16:30') })
    await sync()
    expect(live()[0]).toMatchObject({ colorId: '5', start: { dateTime: at('16:00') } })
    expect(live()[0]!.description).toMatch(/^Traer llaves\n\n/)
  })

  it('cambiar cómo se ve actualiza lo ya enviado', async () => {
    await connect()
    const patient = await maria()
    await book({ patientId: patient.id, serviceId: service })
    await sync()
    expect((await req('PATCH', '/calendar-connection', { profile: 'private' })).body.connection.pending).toBe(1)
    await sync()
    expect(live().map((e) => e.summary)).toEqual(['Turno reservado'])
  })

  it('pedidos a la vez no duplican', async () => {
    await connect()
    await book()
    await book({}, '11:00')
    await Promise.all([sync(), sync(), sync(), calendar.run()])
    await sync()
    expect(events()).toHaveLength(2)
    expect(google.state.calls.filter((c) => c === 'POST')).toHaveLength(2)
  })
})

describe('cuando algo falla', () => {
  it('una respuesta perdida no duplica ni deja un evento suelto al cancelar', async () => {
    await connect()
    const a = await book()
    const b = await book({}, '11:00')
    let lost = 0
    google.state.lose = (c) => c === 'POST' && ++lost <= 1
    await sync()
    expect(live()).toHaveLength(1)
    expect(await syncOf(a.id)).toBe('pending')
    await req('PATCH', `/appointments/${a.id}`, { version: a.version, attention: 'cancelled' })
    await retryNow()
    await sync()
    expect(live().map((e) => e.id)).toEqual([eventIdOf(b.id)])
  })

  it('si Google limita los pedidos, para, espera y después termina', async () => {
    await connect()
    const a = await book()
    await book({}, '11:00')
    google.state.fail = () => ({ status: 403, reason: 'rateLimitExceeded' })
    await sync()
    expect(google.state.calls).toHaveLength(1)
    expect((await req('GET', '/calendar-connection')).body.connection).toMatchObject({ status: 'connected', failing: true, pending: 2 })
    for (let i = 0; i < 2; i++) {
      await retryNow()
      await sync()
    }
    expect(await syncOf(a.id)).toBe('error')
    google.state.fail = undefined
    await retryNow()
    await sync()
    expect(live()).toHaveLength(2)
    expect(await syncOf(a.id)).toBe('synced')
    expect((await req('GET', '/calendar-connection')).body.connection).toMatchObject({ failing: false, pending: 0 })
  })

  it('si se retira el permiso, avisa; al volver se pone al día en el mismo calendario', async () => {
    await connect()
    await book()
    await sync()
    google.withdraw()
    await book({}, '11:00')
    await sync()
    expect((await req('GET', '/calendar-connection')).body.connection).toMatchObject({ status: 'needs_reconnect', pending: 1 })
    await connect()
    await sync()
    expect(own()).toHaveLength(1)
    expect(live()).toHaveLength(2)
  })

  it('si borró el calendario o cambia de cuenta, se arma uno nuevo completo', async () => {
    await connect()
    await book()
    await sync()
    google.calendars.clear()
    await book({}, '11:00')
    await sync()
    expect((await req('GET', '/calendar-connection')).body.connection.status).toBe('needs_reconnect')
    await connect()
    await sync()
    expect(live()).toHaveLength(2)
    email = `otra-${email}`
    await connect({ account: email })
    await sync()
    expect(live()).toHaveLength(2)
  })

  it('desconectar retira el permiso, conserva los eventos y deja de copiar', async () => {
    await connect()
    await book()
    await sync()
    const revoked = google.state.revoked
    expect((await req('DELETE', '/calendar-connection')).status).toBe(204)
    expect(google.state.revoked).toBe(revoked + 1)
    expect((await book({}, '11:00')).sync).toBeUndefined()
    await sync()
    expect(live()).toHaveLength(1)
    expect((await admin.query('SELECT refresh_token FROM google_connections WHERE organization_id = $1', [org.id])).rows[0].refresh_token).toBeNull()
  })
})

describe('disparador programado', () => {
  it('solo lo corre el programador, y alcanza a todas las instituciones', async () => {
    await connect()
    await book()
    expect((await api('POST', '/tasks/calendar-sync')).status).toBe(403)
    expect((await api('POST', '/tasks/calendar-sync', { token: titular.token })).status).toBe(403)
    expect((await call('POST', '/tasks/calendar-sync', { token: 'programador' })).status).toBe(403)
    expect((await api('POST', '/tasks/calendar-sync', { token: 'programador' })).status).toBe(204)
    expect(live()).toHaveLength(1)
  })
  it('exige la firma de Google, esa cuenta de servicio y este destinatario', async () => {
    const mine = await generateKeyPair('RS256')
    const keys = { keys: [{ ...(await exportJWK(mine.publicKey)), kid: 'k', alg: 'RS256' }] }
    const server = createServer((_, response) => response.setHeader('Content-Type', 'application/json').end(JSON.stringify(keys)))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const check = schedulerCheck(
      { caller: 'tareas@proyecto.iam.gserviceaccount.com', audience: 'https://app.prueba.test' },
      `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    )
    const token = (claims: object = {}, key = mine.privateKey, audience = 'https://app.prueba.test') =>
      new SignJWT({ email: 'tareas@proyecto.iam.gserviceaccount.com', email_verified: true, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer('https://accounts.google.com').setAudience(audience).setExpirationTime('5m').sign(key)
    expect(await check(await token())).toBe(true)
    expect(await check(await token({ email: 'otra@example.com' }))).toBe(false)
    expect(await check(await token({}, mine.privateKey, 'https://otra.test'))).toBe(false)
    expect(await check(await token({}, (await generateKeyPair('RS256')).privateKey))).toBe(false)
    expect(await check('cualquiera')).toBe(false)
    server.close()
  })
})
