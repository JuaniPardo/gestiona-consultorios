import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import { calendarFinishSchema, calendarPatchSchema, calendarStartSchema, calendarState } from '@/modules/calendar/schemas'
import type { CalendarConnection, CalendarConnectionView, CalendarProfile } from '@/modules/calendar/types'
import type { Access } from '../access'
import { GoogleError } from '../google/api'
import type { CalendarSync } from '../google/sync'
import { audit, bearer, forOrganization, parseBody, type Ctx, type Deps, type Env } from '../http'

/** Secreto de un intento: sin él, el código de la vuelta no sirve en otro navegador ni para otra persona. */
const COOKIE = 'gc_calendar'
const CALENDAR_NOTE =
  'Lo actualiza la app del consultorio. Por ahora, lo que se cambie o se agregue acá no llega a la app, y un cambio de horario se reemplaza cuando el turno se modifica allá.'

interface Attempt {
  userId: string
  state: string
  verifier: string
  returnTo: string
  profile: CalendarProfile
}

interface ConnectionRow {
  id: string
  status: CalendarConnection['status'] | 'disconnected'
  google_subject: string
  google_email: string
  calendar_id: string
  calendar_name: string
  profile: CalendarProfile
  last_sync_at: Date | null
  last_error: string | null
}

const COLUMNS = 'id, status, google_subject, google_email, calendar_id, calendar_name, profile, last_sync_at, last_error'

const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const notCompleted = () =>
  new HttpProblem('validation', 'No se completó la conexión. Probá de nuevo y, si Google muestra casillas, dejalas marcadas.')

const fromGoogle = async <T>(operation: Promise<T>): Promise<T> => {
  try {
    return await operation
  } catch (error) {
    if (!(error instanceof GoogleError)) throw error
    console.error(JSON.stringify({ level: 'error', event: 'google_connect', error: error.message }))
    throw new HttpProblem('provider_unavailable', 'Google no respondió como se esperaba. Probá de nuevo en unos minutos.')
  }
}

/** La conexión de la agenda propia, retenida si se va a cambiar. */
async function ownConnection({ db, organization, professionalId }: Access, lock = false): Promise<ConnectionRow | undefined> {
  if (!professionalId) return undefined
  const { rows } = await db.query<ConnectionRow>(
    `SELECT ${COLUMNS} FROM google_connections WHERE organization_id = $1 AND professional_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [organization.id, professionalId],
  )
  return rows[0]
}

export function calendarConnectionRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()
  const { calendar: configured } = deps
  const secure = deps.config.NODE_ENV === 'production'
  const cookiePath = (access: Access) => `/api/v1/organizations/${access.organization.id}/calendar-connection`

  const need = (): CalendarSync => {
    if (!configured) throw new HttpProblem('provider_unavailable', 'La conexión con Google Calendar no está activada')
    return configured
  }
  const ownAgenda = (access: Access): string => {
    if (!access.professionalId) throw new HttpProblem('validation', 'Solo se puede conectar una agenda propia, y tu cuenta no tiene')
    return access.professionalId
  }

  const view = async (access: Access): Promise<CalendarConnectionView> => {
    const row = await ownConnection(access)
    const base = { available: Boolean(configured), hasAgenda: Boolean(access.professionalId) }
    if (!row || row.status === 'disconnected') return base
    const { rows } = await access.db.query<{ pending: number }>(
      'SELECT count(*)::int AS pending FROM google_sync WHERE organization_id = $1 AND connection_id = $2 AND pending',
      [access.organization.id, row.id],
    )
    return {
      ...base,
      connection: {
        status: row.status, email: row.google_email, calendarName: row.calendar_name, profile: row.profile,
        pending: rows[0]!.pending, failing: row.last_error !== null, lastSyncAt: row.last_sync_at?.toISOString(),
      },
    }
  }

  routes.get('/calendar-connection', org('connections.manage', view))

  routes.post('/calendar-connection/start', org('connections.manage', async (access, c) => {
    const { returnTo, profile } = await parseBody(c, calendarStartSchema)
    const { api } = need()
    ownAgenda(access)
    const attempt: Attempt = {
      userId: access.userId, returnTo, profile, verifier: randomBytes(32).toString('base64url'),
      state: calendarState(access.organization.slug, randomBytes(24).toString('base64url')),
    }
    setCookie(c, COOKIE, Buffer.from(JSON.stringify(attempt)).toString('base64url'), {
      httpOnly: true, sameSite: 'Strict', path: cookiePath(access), secure, maxAge: 600,
    })
    return { url: api.consentUrl(returnTo, attempt.state, createHash('sha256').update(attempt.verifier).digest('base64url')) }
  }))

  const readAttempt = (access: Access, c: Ctx, state: string): Attempt => {
    const cookie = getCookie(c, COOKIE)
    deleteCookie(c, COOKIE, { path: cookiePath(access), secure })
    const attempt = cookie && (JSON.parse(Buffer.from(cookie, 'base64url').toString()) as Attempt)
    if (!attempt || attempt.userId !== access.userId || !sameText(attempt.state, state)) throw notCompleted()
    return attempt
  }

  routes.post('/calendar-connection', org('connections.manage', async (access, c): Promise<CalendarConnectionView> => {
    const { code, state } = await parseBody(c, calendarFinishSchema)
    const { api, vault } = need()
    const professionalId = ownAgenda(access)
    const attempt = readAttempt(access, c, state)
    const grant = await fromGoogle(api.exchange(code, attempt.verifier, attempt.returnTo))
    if (!grant) throw notCompleted()

    const { db, organization } = access
    const previous = await ownConnection(access, true)
    // Con la misma cuenta se sigue usando el mismo calendario, salvo que lo hayan borrado.
    const keep = previous?.google_subject === grant.subject && (await fromGoogle(api.calendarExists(grant.accessToken, previous.calendar_id)))
    const name = keep ? previous.calendar_name : `Turnos · ${organization.branding.displayName}`
    const calendarId = keep
      ? previous.calendar_id
      : await fromGoogle(api.createCalendar(grant.accessToken, { summary: name, description: CALENDAR_NOTE, timeZone: organization.timezone }))
    const id = previous?.id ?? randomUUID()
    if (previous && !keep) {
      await db.query('DELETE FROM google_event_links WHERE organization_id = $1 AND connection_id = $2', [organization.id, id])
    }
    await db.query(
      `INSERT INTO google_connections AS g (id, organization_id, professional_id, connected_by, status, google_subject, google_email,
         calendar_id, calendar_name, profile, app_url, refresh_token)
       VALUES ($1, $2, $3, $4, 'connected', $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (organization_id, professional_id) DO UPDATE SET
         connected_by = excluded.connected_by, status = 'connected', google_subject = excluded.google_subject,
         google_email = excluded.google_email, calendar_id = excluded.calendar_id, calendar_name = excluded.calendar_name,
         -- No excluded.refresh_token: leerlo exige un permiso que la API no tiene.
         profile = excluded.profile, app_url = excluded.app_url, refresh_token = $11,
         exports_from = CASE WHEN $12 THEN g.exports_from ELSE now() END, last_error = NULL, lease_until = NULL`,
      [
        id, organization.id, professionalId, access.userId, grant.subject, grant.email, calendarId, name, attempt.profile,
        new URL(attempt.returnTo).origin, vault.seal(grant.refreshToken, id), keep,
      ],
    )
    await audit(access, 'calendar.connect', { type: 'google_connection', id }, { profile: attempt.profile, newCalendar: !keep })
    return view(access)
  }))

  routes.patch('/calendar-connection', org('connections.manage', async (access, c): Promise<CalendarConnectionView> => {
    const { profile } = await parseBody(c, calendarPatchSchema)
    const row = await ownConnection(access, true)
    if (!row || row.status === 'disconnected') throw new HttpProblem('not_found', 'No hay un calendario conectado')
    if (row.profile !== profile) {
      await access.db.query('UPDATE google_connections SET profile = $3 WHERE organization_id = $1 AND id = $2', [access.organization.id, row.id, profile])
      await audit(access, 'calendar.set_profile', { type: 'google_connection', id: row.id }, { profile: [row.profile, profile] })
    }
    return view(access)
  }))

  // Lo ya copiado queda en Google: borrar el calendario lo decide la persona.
  routes.delete('/calendar-connection', org('connections.manage', async (access) => {
    const row = await ownConnection(access, true)
    if (!row || row.status === 'disconnected') return
    const { organization, db } = access
    // Sin la clave que lo cifró no se puede retirar en Google, pero igual se borra de acá.
    const token = await configured?.savedToken(organization.id, row.id).catch(() => null)
    await db.query(
      `UPDATE google_connections SET status = 'disconnected', refresh_token = NULL, last_error = NULL WHERE organization_id = $1 AND id = $2`,
      [organization.id, row.id],
    )
    await audit(access, 'calendar.disconnect', { type: 'google_connection', id: row.id })
    if (token) await configured!.api.revoke(token).catch(() => undefined)
  }))

  /** La app lo pide apenas guarda un turno, para no esperar al disparador programado. */
  const allowed = org('appointments.write', async ({ organization }) => ({ id: organization.id }))
  routes.post('/calendar-connection/sync', async (c) => {
    const response = await allowed(c)
    // Fuera de la transacción del permiso: hablar con Google no debe retener una conexión a la base.
    const { id } = (await response.json()) as { id: string }
    await configured?.run(id)
    return c.body(null, 204)
  })

  return routes
}

/** Tareas programadas. En Cloud Run no hay procesos siempre encendidos: las llama Cloud Scheduler. */
export function taskRoutes({ calendar, isScheduler }: Deps) {
  const routes = new Hono<Env>()
  routes.post('/tasks/calendar-sync', async (c) => {
    const token = bearer(c)
    if (!token || !(await isScheduler?.(token))) throw permissionDenied()
    await calendar?.run()
    return c.body(null, 204)
  })
  return routes
}
