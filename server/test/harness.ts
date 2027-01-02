import { randomUUID } from 'node:crypto'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, inject } from 'vitest'
import { createApp } from '../src/app'
import { localIdentity, localSubject } from '../src/auth/local'
import type { IdentityProvider } from '../src/auth/provider'
import { createPool } from '../src/db'
import type { Deps } from '../src/http'
import { createStorage } from '../src/storage'
import { assertContract } from './contract'

export const PASSWORD = 'solo-para-pruebas'
export const identity = localIdentity(PASSWORD)
export const pool = createPool(inject('apiUrl'), 20)
export const admin = new pg.Pool({ connectionString: inject('adminUrl'), max: 2, options: '-c search_path=app,extensions' })
const env = process.env
/** Almacenamiento local que se comporta como R2. Se levanta con `npm run storage:local`. */
export const storage = createStorage({
  STORAGE_ENDPOINT: env.TEST_STORAGE_ENDPOINT ?? 'http://localhost:9000/cdn-cgi/local/r2/s3',
  STORAGE_BUCKET: env.TEST_STORAGE_BUCKET ?? 'fotos-local',
  STORAGE_ACCESS_KEY_ID: env.TEST_STORAGE_ACCESS_KEY_ID ?? 'solo-local',
  STORAGE_SECRET_ACCESS_KEY: env.TEST_STORAGE_SECRET_ACCESS_KEY ?? 'solo-local',
})!
const config = { NODE_ENV: 'test', CLIENT_IP_HEADER: 'x-prueba-ip' } as const
export const app = createApp({ pool, identity, config, storage })
/** La misma API sin almacenamiento configurado. */
export const appWithoutStorage = createApp({ pool, identity, config })
afterAll(() => Promise.all([pool.end(), admin.end()]))

export interface Reply<T = any> {
  status: number
  body: T
  cookie: string | null
}

interface CallOptions {
  token?: string
  body?: unknown
  key?: string
  cookie?: string
  ip?: string
}

/** Hace un pedido y comprueba que la respuesta cumpla el contrato. */
const caller = (target: typeof app) => async <T = any>(method: string, path: string, options: CallOptions = {}): Promise<Reply<T>> => {
  const response = await target.request(`/api/v1${path}`, {
    method,
    headers: {
      'x-prueba-ip': options.ip ?? '10.0.0.1',
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
      ...(options.key && { 'Idempotency-Key': options.key }),
      ...(options.cookie && { Cookie: options.cookie }),
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : undefined
  assertContract(method, path.split('?')[0]!, response.status, body)
  return { status: response.status, body, cookie: response.headers.get('set-cookie') }
}
export const call = caller(app)
/** La misma API y la misma base con algo más configurado. */
export const withDeps = (extra: Partial<Deps>) => caller(createApp({ pool, identity, config, ...extra }))
/** La misma API y la misma base con otro proveedor de acceso. */
export const withIdentity = (other: IdentityProvider) => caller(createApp({ pool, identity: other, config }))

export type Role = 'OWNER' | 'DOCTOR' | 'RECEPTIONIST'

export interface Member {
  userId: string
  membershipId: string
  email: string
  token: string
  professionalId?: string
}

export async function createUser(name: string) {
  const email = `${name}-${randomUUID().slice(0, 8)}@prueba.test`
  const { rows } = await admin.query('INSERT INTO users (auth_subject, email, full_name) VALUES ($1, $2, $3) RETURNING id', [
    localSubject(email), email, name,
  ])
  return { userId: rows[0].id as string, email, token: (await identity.signIn(email, PASSWORD))!.accessToken }
}

/** Institución ficticia nueva, con historia y seguimientos encendidos: cada prueba trabaja sobre la suya. */
export async function createOrganization(name: string, modules = ['clinical', 'follow_ups']) {
  const slug = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`
  const { rows } = await admin.query('INSERT INTO organizations (slug, name) VALUES ($1, $2) RETURNING id', [slug, name])
  const id = rows[0].id as string
  for (const key of modules) {
    await admin.query('INSERT INTO organization_modules (organization_id, module_key, platform_allowed, org_enabled) VALUES ($1, $2, true, true)', [id, key])
  }

  const member = async (person: string, roles: Role[]): Promise<Member> => {
    const user = await createUser(person)
    const m = await admin.query('INSERT INTO memberships (organization_id, user_id) VALUES ($1, $2) RETURNING id', [id, user.userId])
    const membershipId = m.rows[0].id as string
    for (const role of roles) {
      await admin.query('INSERT INTO membership_roles (organization_id, membership_id, role) VALUES ($1, $2, $3)', [id, membershipId, role])
    }
    if (!roles.includes('DOCTOR')) return { ...user, membershipId }
    const p = await admin.query(
      'INSERT INTO professionals (organization_id, membership_id, display_name) VALUES ($1, $2, $3) RETURNING id', [id, membershipId, person],
    )
    const professionalId = p.rows[0].id as string
    await admin.query(
      `INSERT INTO working_hours (organization_id, professional_id, weekday, starts_at, ends_at)
       SELECT $1, $2, d, '09:00', CASE WHEN d = 6 THEN time '12:00' ELSE time '17:00' END FROM generate_series(1, 6) d`,
      [id, professionalId],
    )
    return { ...user, membershipId, professionalId }
  }

  const service = async (title: string, minutes = 30, aliases: string[] = []): Promise<string> => {
    const s = await admin.query(
      'INSERT INTO services (organization_id, name, default_duration_min) VALUES ($1, $2, $3) RETURNING id', [id, title, minutes],
    )
    for (const alias of aliases) await admin.query('INSERT INTO service_aliases VALUES ($1, $2, $3)', [id, alias, s.rows[0].id])
    return s.rows[0].id as string
  }

  return { id, slug, member, service, path: (rest: string) => `/organizations/${id}${rest}` }
}

export type TestOrganization = Awaited<ReturnType<typeof createOrganization>>

/** Hora del consultorio (UTC−4) de un martes futuro, siempre dentro del horario de atención. */
export const at = (time: string, day = '2030-01-08') => new Date(`${day}T${time}:00-04:00`).toISOString()

export const newKey = () => randomUUID()

export const addPatient = async (org: TestOrganization, token: string, body: Record<string, unknown>) => {
  const reply = await call('POST', org.path('/patients'), { token, key: newKey(), body })
  if (reply.status !== 201) throw new Error(JSON.stringify(reply.body))
  return reply.body as { id: string; version: number }
}

/** Cliente corto para una persona en una institución. */
export const as = (org: TestOrganization, { token }: Pick<Member, 'token'>) => ({
  get: (path: string) => call('GET', org.path(path), { token }),
  post: (path: string, body?: unknown, key = newKey()) => call('POST', org.path(path), { token, body, key }),
  put: (path: string, body: unknown) => call('PUT', org.path(path), { token, body }),
  patch: (path: string, body: unknown) => call('PATCH', org.path(path), { token, body }),
  delete: (path: string) => call('DELETE', org.path(path), { token }),
})
export type Client = ReturnType<typeof as>

/** Contenido de una consulta que se puede cerrar. */
export const content = (extra: Record<string, unknown> = {}) => ({
  reason: 'Líneas en la frente', objective: '', evaluation: '', indications: '',
  procedures: [{
    id: 'p1', name: 'Toxina', zoneOptions: ['Frente'], zones: ['Frente'], reviewed: true,
    products: [{ id: 'x1', name: 'Producto (ejemplo)', amount: '12,5', unit: 'U', lot: '' }],
  }],
  ...extra,
})

/** Empieza, escribe y cierra una consulta. Exige que la paciente ya tenga relación asistencial. */
export async function visit(client: Client, patientId: string, close: Record<string, unknown> = {}) {
  const base = `/patients/${patientId}/encounters`
  const draft = (await client.post(base, {})).body
  const saved = (await client.put(`${base}/${draft.id}`, { version: draft.version, content: content() })).body
  const reply = await client.post(`${base}/${draft.id}/close`, { version: saved.version, outcome: { type: 'on_demand' }, ...close })
  if (reply.status !== 201) throw new Error(JSON.stringify(reply.body))
  return reply.body as { id: string; outcome: { followUpId?: string } }
}

/** Una imagen cualquiera, con ubicación y fecha adentro como las de un celular. */
export const jpeg = (width = 800, color = '#c9a18b') =>
  sharp({ create: { width, height: 600, channels: 3, background: color } })
    .withExif({ IFD0: { Make: 'Celular de prueba' }, IFD3: { GPSLatitudeRef: 'S' } }).jpeg().toBuffer()

/** Sube como lo hace el celular: directo al almacenamiento, con la dirección que dio la API. */
export async function upload(client: Client, linkId: string, bytes: Uint8Array): Promise<string> {
  const ticket = await client.post(`/capture-links/${linkId}/uploads`)
  if (ticket.status !== 201) throw new Error(JSON.stringify(ticket.body))
  const response = await fetch(ticket.body.url, { method: 'PUT', body: bytes as BodyInit, headers: { 'Content-Type': 'image/jpeg' } })
  if (!response.ok) throw new Error(`El almacenamiento respondió ${response.status}`)
  return ticket.body.id as string
}

export const openLink = async (client: Client, patientId: string, encounterId: string) => {
  const link = (await client.post(`/patients/${patientId}/encounters/${encounterId}/capture-links`)).body
  await client.post(`/capture-links/${link.id}/confirm`)
  return link as { id: string }
}

export async function takePhoto(client: Client, patientId: string, encounterId: string, bytes?: Uint8Array) {
  const vinculo = await openLink(client, patientId, encounterId)
  const uploadId = await upload(client, vinculo.id, bytes ?? (await jpeg()))
  const reply = await client.post(`/capture-links/${vinculo.id}/photos`, { patientId, encounterId, zone: 'lips', view: 'front', uploadId })
  if (reply.status !== 201) throw new Error(JSON.stringify(reply.body))
  return { foto: reply.body as { id: string; takenAt: string }, vinculo }
}
