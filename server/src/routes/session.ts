import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { hasPlatformPermission } from '@/core/auth/permissions'
import type { Membership, Session } from '@/core/auth/types'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import { activeMembership, identify, listOrganizations } from '../access'
import { attemptLimiter } from '../auth/rateLimit'
import { transaction, type Client } from '../db'
import { bearer, parseBody, subjectOf, type Ctx, type Deps, type Env } from '../http'

const REFRESH_COOKIE = 'gc_refresh'
const COOKIE_PATH = '/api/v1/auth'

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(3, 'Escribí tu correo').max(200),
  password: z.string().min(1, 'Escribí tu contraseña').max(200),
})

/** Con `SET LOCAL` se mira cada organización por separado: la base solo muestra la informada. */
async function sessionOf(db: Client, subject: string): Promise<Session> {
  const userId = await identify(db, subject)
  const { rows } = await db.query<{ full_name: string; super_admin: boolean }>(
    'SELECT full_name, is_super_admin() AS super_admin FROM users WHERE id = $1',
    [userId],
  )
  const organizations = await db.query<{ id: string }>('SELECT id FROM organizations ORDER BY name, id')
  const memberships: Membership[] = []
  for (const { id } of organizations.rows) {
    await identify(db, subject, id)
    const membership = await activeMembership(db)
    if (membership) memberships.push(membership)
  }
  return {
    user: { id: userId, name: rows[0]!.full_name, platformRole: rows[0]!.super_admin ? 'SUPER_ADMIN' : undefined },
    memberships,
  }
}

export function sessionRoutes({ pool, identity, config }: Deps) {
  const routes = new Hono<Env>()
  const perAccount = attemptLimiter(8)
  const perAddress = attemptLimiter(50)

  // En una lista, la última dirección la agregó el intermediario; las anteriores las puede inventar quien llama.
  const addressOf = (c: Ctx): string =>
    (config.CLIENT_IP_HEADER && c.req.header(config.CLIENT_IP_HEADER)?.split(',').at(-1)?.trim()) ||
    getConnInfo(c).remote.address || 'desconocida'

  const keepRefresh = (c: Ctx, token: string) =>
    setCookie(c, REFRESH_COOKIE, token, {
      httpOnly: true, sameSite: 'Strict', path: COOKIE_PATH, secure: config.NODE_ENV === 'production',
      maxAge: 30 * 24 * 3600,
    })
  const dropRefresh = (c: Ctx) => deleteCookie(c, REFRESH_COOKIE, { path: COOKIE_PATH, secure: config.NODE_ENV === 'production' })

  routes.post('/auth/login', async (c) => {
    const { email, password } = await parseBody(c, loginSchema)
    const address = addressOf(c)
    const account = `${address} ${email}`
    perAccount.assert(account)
    perAddress.assert(address)
    const tokens = await identity.signIn(email, password)
    if (!tokens) {
      perAccount.fail(account)
      perAddress.fail(address)
      throw new HttpProblem('unauthenticated', 'El correo o la contraseña no son correctos')
    }
    perAccount.clear(account)
    const subject = await identity.verify(tokens.accessToken)
    if (!subject) throw new HttpProblem('server_error', 'Algo falló. Probá de nuevo.')
    try {
      const session = await transaction(pool, 'app_api', (db) => sessionOf(db, subject))
      keepRefresh(c, tokens.refreshToken)
      return c.json({ token: tokens.accessToken, session })
    } catch (error) {
      // El proveedor la conoce pero acá no está dada de alta, o está suspendida.
      if (!(error instanceof HttpProblem)) throw error
      await identity.signOut(tokens).catch(() => undefined)
      throw new HttpProblem('permission_denied', 'Tu cuenta no tiene acceso. Pedíselo a quien administra el consultorio.')
    }
  })

  routes.post('/auth/refresh', async (c) => {
    const current = getCookie(c, REFRESH_COOKIE)
    const tokens = current ? await identity.refresh(current) : null
    if (!tokens) {
      dropRefresh(c)
      return c.json({ code: 'unauthenticated', message: 'Volvé a ingresar' }, 401)
    }
    keepRefresh(c, tokens.refreshToken)
    return c.json({ token: tokens.accessToken })
  })

  routes.post('/auth/logout', async (c) => {
    dropRefresh(c)
    await identity
      .signOut({ accessToken: bearer(c), refreshToken: getCookie(c, REFRESH_COOKIE) })
      .catch(() => undefined)
    return c.body(null, 204)
  })

  routes.get('/session', async (c) => {
    const subject = await subjectOf(c, identity)
    return c.json(await transaction(pool, 'app_api', (db) => sessionOf(db, subject)))
  })

  routes.get('/platform/organizations', async (c) => {
    const subject = await subjectOf(c, identity)
    return c.json(
      await transaction(pool, 'app_platform', async (db) => {
        await identify(db, subject)
        const { rows } = await db.query<{ ok: boolean }>('SELECT is_super_admin() AS ok')
        const role = rows[0]?.ok ? ('SUPER_ADMIN' as const) : undefined
        if (!hasPlatformPermission(role, 'platform.organizations.manage')) throw permissionDenied()
        return listOrganizations(db)
      }),
    )
  })

  return routes
}
