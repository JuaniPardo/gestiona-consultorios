import type { EntityTable } from 'dexie'
import { HttpResponse, type StrictRequest, type DefaultBodyType } from 'msw'
import type { z } from 'zod'
import { hasPermission, type Permission } from '@/core/auth/permissions'
import type { User } from '@/core/auth/types'
import type { ApiErrorBody, ApiErrorCode } from '@/core/http/client'
import type { Organization } from '@/core/organization/types'
import { db, getSettings, type MembershipRow } from '../db'

const STATUS: Record<ApiErrorCode, number> = {
  validation: 422,
  unauthenticated: 401,
  permission_denied: 403,
  not_found: 404,
  slot_taken: 409,
  availability_warning: 409,
  version_mismatch: 412,
  possible_duplicate: 409,
  provider_unavailable: 503,
  server_error: 500,
  network: 503,
}

export class HttpProblem extends Error {
  readonly body: ApiErrorBody
  constructor(code: ApiErrorCode, message: string, details?: unknown) {
    super(message)
    this.body = { code, message, details }
  }
}

type Req = StrictRequest<DefaultBodyType>

/** Corre una operación y traduce cualquier problema al contrato de errores. */
export async function respond(operation: () => Promise<unknown>, status = 200) {
  try {
    const result = await operation()
    return result === undefined ? new HttpResponse(null, { status: 204 }) : HttpResponse.json(result as object, { status })
  } catch (error) {
    if (error instanceof HttpProblem) return HttpResponse.json(error.body, { status: STATUS[error.body.code] })
    console.error('[api simulada]', error)
    return HttpResponse.json({ code: 'server_error', message: 'Algo falló. Probá de nuevo.' }, { status: 500 })
  }
}

/** Como `respond`, aplicando el fallo elegido en los controles de la demo. */
export async function respondWrite(operation: () => Promise<unknown>, status = 200) {
  const settings = await getSettings()
  if (settings.nextWrite !== 'ok') {
    await db.meta.put({ key: 'settings', value: { ...settings, nextWrite: 'ok' } })
  }
  if (settings.nextWrite === 'reject') {
    return respond(() =>
      Promise.reject(new HttpProblem('server_error', 'No se pudo guardar. Lo que escribiste sigue acá.')),
    )
  }
  const response = await respond(operation, status)
  return settings.nextWrite === 'lost_response' ? HttpResponse.error() : response
}

const TOKEN_PREFIX = 'demo:'
export const tokenFor = (userId: string) => TOKEN_PREFIX + userId

export async function authenticate(request: Req): Promise<User> {
  const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? ''
  const user = token.startsWith(TOKEN_PREFIX) ? await db.users.get(token.slice(TOKEN_PREFIX.length)) : undefined
  if (!user) throw new HttpProblem('unauthenticated', 'Volvé a ingresar')
  return user
}

export interface Access {
  user: User
  organization: Organization
  membership: MembershipRow
}

/**
 * Comprueba sesión, pertenencia y permiso en cada solicitud. Una organización
 * ajena y una inexistente responden igual.
 */
export async function authorize(request: Req, orgId: unknown, permission: Permission): Promise<Access> {
  const user = await authenticate(request)
  const organizationId = String(orgId)
  const [membership, organization] = await Promise.all([
    db.memberships.get([user.id, organizationId]),
    db.organizations.get(organizationId),
  ])
  if (!membership || organization?.status !== 'active' || !hasPermission(membership.roles, permission)) {
    throw new HttpProblem('permission_denied', 'No tenés permiso para ver o hacer esto')
  }
  return { user, organization, membership }
}

export async function parseBody<T extends z.ZodType>(request: Req, schema: T): Promise<z.output<T>> {
  // Se lee de una copia: las altas vuelven a leer el cuerpo para comparar reintentos.
  const result = schema.safeParse(await request.clone().json().catch(() => null))
  if (result.success) return result.data
  const fields = Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]))
  throw new HttpProblem('validation', result.error.issues[0]?.message ?? 'Revisá los datos', { fields })
}

/** Lo que cambia entre un intento y su reintento sin que cambie el pedido. */
const ATTEMPT_FIELDS = new Set(['acceptWarnings', 'acceptDuplicates', 'baseRevision'])

/** Contenido del pedido, para reconocer una clave reutilizada con otros datos. */
async function contentOf(request: Req): Promise<string> {
  return JSON.stringify(await request.json().catch(() => null), (key, value: unknown) =>
    ATTEMPT_FIELDS.has(key) ? undefined : value,
  )
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Una escritura por vez, también entre pestañas, para que comprobar y guardar
 * sean un solo paso. Se usa un bloqueo y no una transacción larga de IndexedDB,
 * que se cierra sola si entre dos consultas hay demasiado cálculo.
 */
export function exclusive<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('gc-demo-write', operation) as Promise<T>
  const result = queue.then(operation)
  queue = result.catch(() => undefined)
  return result
}

/**
 * Repetir un alta con la misma clave devuelve el primer resultado. Con otros
 * datos se rechaza: si no, lo nuevo se perdería sin aviso. Llamar dentro de `exclusive`.
 */
export async function createOnce<T extends { id: string }>(
  orgId: string,
  request: Req,
  table: EntityTable<T, 'id'>,
  build: () => Promise<T>,
): Promise<T> {
  const header = request.headers.get('Idempotency-Key')
  if (!header) throw new HttpProblem('validation', 'Falta la clave de idempotencia')
  const key = `${orgId}:${new URL(request.url).pathname}:${header}`
  const previous = await db.idempotency.get(key)
  const content = await contentOf(request)
  if (previous) {
    if (previous.content !== content) {
      throw new HttpProblem('validation', 'Esto ya se había guardado con otros datos. Revisá lo guardado antes de repetirlo.')
    }
    return previous.body as T
  }
  const body = await build()
  await db.transaction('rw', table, db.idempotency, async () => {
    await table.put(body)
    await db.idempotency.add({ key, content, body })
  })
  return body
}
