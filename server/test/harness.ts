import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, inject } from 'vitest'
import { createApp } from '../src/app'
import { localIdentity, localSubject } from '../src/auth/local'
import { createPool } from '../src/db'
import { assertContract } from './contract'

export const PASSWORD = 'solo-para-pruebas'
export const identity = localIdentity(PASSWORD)
const pool = createPool(inject('apiUrl'), 20)
export const admin = new pg.Pool({ connectionString: inject('adminUrl'), max: 2, options: '-c search_path=app,extensions' })
export const app = createApp({ pool, identity, config: { NODE_ENV: 'test', CLIENT_IP_HEADER: 'x-prueba-ip' } })
afterAll(() => Promise.all([pool.end(), admin.end()]))

export interface Reply<T = any> {
  status: number
  body: T
  cookie: string | null
}

/** Hace un pedido y comprueba que la respuesta cumpla el contrato. */
export async function call<T = any>(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; key?: string; cookie?: string; ip?: string } = {},
): Promise<Reply<T>> {
  const response = await app.request(`/api/v1${path}`, {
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

/** Institución ficticia nueva: cada prueba trabaja sobre la suya. */
export async function createOrganization(name: string) {
  const slug = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`
  const { rows } = await admin.query('INSERT INTO organizations (slug, name) VALUES ($1, $2) RETURNING id', [slug, name])
  const id = rows[0].id as string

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
