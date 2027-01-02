import { createHash } from 'node:crypto'
import type { Context } from 'hono'
import type { z } from 'zod'
import { hasPlatformPermission, type Permission, type PlatformPermission } from '@/core/auth/permissions'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import type { IdentityProvider } from './auth/provider'
import { authorize, identify, type Access } from './access'
import type { Config } from './config'
import { isUuid, transaction, type Pool } from './db'
import type { CalendarSync } from './google/sync'
import type { Storage } from './storage'

export interface Deps {
  pool: Pool
  identity: IdentityProvider
  /** Sin configurar, todo funciona menos las fotos. */
  storage?: Storage
  /** Sin configurar, la agenda funciona sola y Google no se menciona. */
  calendar?: CalendarSync
  /** Comprueba que quien pide una tarea programada sea el programador de Google Cloud. */
  isScheduler?: (token: string) => Promise<boolean>
  config: Pick<Config, 'NODE_ENV' | 'CLIENT_IP_HEADER' | 'STATIC_DIR'>
}

export type Env = { Variables: { requestId: string } }
export type Ctx = Context<Env>

export const bearer = (c: Ctx): string | undefined => /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1]

/** Identificador de quien hace el pedido según el proveedor de acceso. */
export async function subjectOf(c: Ctx, identity: IdentityProvider): Promise<string> {
  const token = bearer(c)
  const subject = token && (await identity.verify(token))
  if (!subject) throw new HttpProblem('unauthenticated', 'Volvé a ingresar')
  return subject
}

export type OrgHandler = (access: Access, c: Ctx) => Promise<unknown>

/**
 * Única forma de atender un pedido de una organización: comprueba ingreso, membresía,
 * permiso y módulo, y corre todo en una transacción. Exige nombrar el permiso.
 */
export const forOrganization =
  ({ pool, identity }: Deps) =>
  (permission: Permission, handler: OrgHandler, status: 200 | 201 = 200) =>
  async (c: Ctx): Promise<Response> => {
    const subject = await subjectOf(c, identity)
    const request = { subject, organizationId: c.req.param('orgId') ?? '', requestId: c.get('requestId') }
    const result = await transaction(pool, 'app_api', async (db) => handler(await authorize(db, request, permission), c))
    return result === undefined ? c.body(null, 204) : c.json(result as object, status)
  }

/** Quien administra la plataforma. No trae una organización: ese rol no entra a ninguna. */
export interface PlatformAccess extends Pick<Access, 'db' | 'requestId' | 'userId'> {}

/** Como `forOrganization`, para la administración general. Usa otro usuario de base, sin permiso sobre turnos ni pacientes. */
export const forPlatform =
  ({ pool, identity }: Deps) =>
  (permission: PlatformPermission, handler: (access: PlatformAccess, c: Ctx) => Promise<unknown>, status: 200 | 201 = 200) =>
  async (c: Ctx): Promise<Response> => {
    const subject = await subjectOf(c, identity)
    const result = await transaction(pool, 'app_platform', async (db) => {
      const userId = await identify(db, subject)
      const { rows } = await db.query<{ ok: boolean }>('SELECT is_super_admin() AS ok')
      if (!hasPlatformPermission(rows[0]?.ok ? 'SUPER_ADMIN' : undefined, permission)) throw permissionDenied()
      return handler({ db, requestId: c.get('requestId'), userId }, c)
    })
    return result === undefined ? c.body(null, 204) : c.json(result as object, status)
  }

const jsonOf = (c: Ctx): Promise<unknown> => c.req.json().catch(() => null)

export async function parseBody<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.output<T>> {
  const result = schema.safeParse(await jsonOf(c))
  if (result.success) return result.data
  const fields = Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]))
  throw new HttpProblem('validation', result.error.issues[0]?.message ?? 'Revisá los datos', { fields })
}

/** Lo que cambia entre un intento y su reintento sin que cambie el pedido. */
const ATTEMPT_FIELDS = new Set(['acceptWarnings', 'acceptDuplicates', 'baseRevision'])

/**
 * Repetir un alta con la misma clave devuelve lo ya guardado. Dos pedidos simultáneos con la
 * misma clave se esperan: el segundo queda detenido en el INSERT hasta que termina el primero.
 */
export async function createOnce({ db, organization, userId }: Access, c: Ctx, build: () => Promise<string>): Promise<string> {
  const key = c.req.header('Idempotency-Key')
  if (!isUuid(key)) throw new HttpProblem('validation', 'Falta la clave de idempotencia')
  const content = JSON.stringify(await jsonOf(c), (name, value: unknown) => (ATTEMPT_FIELDS.has(name) ? undefined : value))
  const hash = createHash('sha256').update(`${c.req.method} ${c.req.path}\n${content}`).digest()
  const params = [organization.id, userId, key]
  const inserted = await db.query(
    `INSERT INTO idempotency_keys (organization_id, user_id, key, request_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING`,
    [...params, hash],
  )
  if (inserted.rowCount === 0) {
    const { rows } = await db.query<{ request_hash: Buffer; resource_id: string }>(
      'SELECT request_hash, resource_id FROM idempotency_keys WHERE organization_id = $1 AND user_id = $2 AND key = $3',
      params,
    )
    if (!rows[0]?.request_hash.equals(hash)) {
      throw new HttpProblem('validation', 'Esto ya se había guardado con otros datos. Revisá lo guardado antes de repetirlo.')
    }
    return rows[0].resource_id
  }
  const id = await build()
  await db.query(
    `UPDATE idempotency_keys SET resource_id = $4, status_code = 201
     WHERE organization_id = $1 AND user_id = $2 AND key = $3`,
    [...params, id],
  )
  return id
}

/** Deja constancia en la misma transacción: si no se guarda el cambio, tampoco el registro. */
export async function audit(
  { db, organization, userId, requestId }: PlatformAccess & { organization: { id: string } },
  action: string,
  resource: { type: string; id: string },
  changes: Record<string, unknown> = {},
) {
  await db.query(
    `INSERT INTO audit_events (organization_id, actor_user_id, source, action, resource_type, resource_id, changes, request_id)
     VALUES ($1, $2, 'app', $3, $4, $5, $6, $7)`,
    [organization.id, userId, action, resource.type, resource.id, JSON.stringify(changes), requestId],
  )
}

/** Antes y después de cada campo que cambió. */
export const diff = <T extends object>(before: T, after: T, fields: readonly (keyof T)[]) =>
  Object.fromEntries(
    fields.filter((f) => before[f] !== after[f]).map((f) => [f, [before[f] ?? null, after[f] ?? null]]),
  )
