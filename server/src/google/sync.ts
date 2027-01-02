import { localDateOf } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { projectToGoogle, type GoogleProfile } from '@/modules/reconciliation/domain/googleProjection'
import { transaction, type Client, type Pool } from '../db'
import { GoogleError, type EventContent, type GoogleApi } from './api'
import type { Vault } from './vault'

/** Un pedido no espera más que esto; lo que falte sale en el siguiente. */
const RUN_MS = 25_000
const BATCH = 20

interface Due {
  id: string
  wanted: boolean
  version: number
  patient_version: number | null
  attempts: number
  known: boolean
  professional_id: string
  patient_id: string | null
  service_id: string | null
  starts_at: Date
  ends_at: Date
  confirmation: Appointment['confirmation']
  attention: Appointment['attention']
  first_name: string | null
  last_name: string | null
}

interface Connection {
  organization_id: string
  id: string
  calendar_id: string
  profile: Exclude<GoogleProfile, 'original'>
  app_url: string
  refresh_token: Buffer
  slug: string
  time_zone: string
}

/** Identificador estable y válido en Google: repetir un alta choca en vez de duplicar. */
export const eventIdOf = (appointmentId: string) => appointmentId.replaceAll('-', '')

const gone = (error: unknown) => error instanceof GoogleError && (error.status === 404 || error.status === 410)
const isStatus = (error: unknown, status: number) => error instanceof GoogleError && error.status === status

/** La persona tiene que volver a conectar: quitó el permiso, venció, o borró el calendario. */
class ReconnectNeeded extends Error {}

/** No es un problema de este turno: seguir con los demás daría lo mismo. */
const stopsRun = (e: GoogleError) => e.status === 0 || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500

export function createCalendarSync(pool: Pool, api: GoogleApi, vault: Vault) {
  const inOrganization = <T>(organizationId: string, operation: (db: Client) => Promise<T>) =>
    transaction(pool, 'app_worker', async (db) => {
      await db.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId])
      return operation(db)
    })

  const findDue = (c: Connection) =>
    inOrganization(c.organization_id, async (db) => {
      const { rows } = await db.query<Due>(
        `SELECT a.id, s.wanted, a.version, p.version AS patient_version, s.attempts, l.appointment_id IS NOT NULL AS known,
           a.professional_id, a.patient_id, a.service_id, a.starts_at, a.ends_at, a.confirmation, a.attention, p.first_name, p.last_name
         FROM google_sync s
         JOIN appointments a ON a.organization_id = s.organization_id AND a.id = s.appointment_id
         LEFT JOIN patients p ON p.organization_id = a.organization_id AND p.id = a.patient_id
         LEFT JOIN google_event_links l
           ON l.organization_id = s.organization_id AND l.connection_id = s.connection_id AND l.appointment_id = s.appointment_id
         WHERE s.organization_id = $1 AND s.connection_id = $2 AND s.pending AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
         ORDER BY s.starts_at, a.id LIMIT ${BATCH}`,
        [c.organization_id, c.id],
      )
      return rows
    })

  const contentOf = (c: Connection, a: Due, currentDescription: string): EventContent => {
    const start = a.starts_at.toISOString()
    const end = a.ends_at.toISOString()
    const { summary, description } = projectToGoogle({
      appointment: {
        start, end, confirmation: a.confirmation, attention: a.attention, professionalId: a.professional_id,
        patientId: a.patient_id ?? undefined, serviceId: a.service_id ?? undefined,
        // Lo anotado al reservar puede nombrar el tratamiento: no sale de la app.
        originalText: '', origin: 'app',
      },
      patient: a.patient_id ? { firstName: a.first_name ?? '', lastName: a.last_name ?? undefined } : undefined,
      currentDescription,
      link: `${c.app_url}/o/${c.slug}/agenda?fecha=${localDateOf(start, c.time_zone)}&turno=${a.id}`,
      profile: c.profile,
    })
    return { summary, description, start: { dateTime: start }, end: { dateTime: end }, status: 'confirmed', visibility: 'private' }
  }

  /** Deja el evento como el turno, respetando lo que la persona anotó en él. */
  const update = async (c: Connection, token: string, a: Due): Promise<void> => {
    const event = await api.getEvent(token, c.calendar_id, eventIdOf(a.id))
    const content = contentOf(c, a, event.description ?? '')
    const same = event.status !== 'cancelled' && event.summary === content.summary && (event.description ?? '') === content.description &&
      event.visibility === content.visibility &&
      Date.parse(event.start?.dateTime ?? '') === a.starts_at.getTime() && Date.parse(event.end?.dateTime ?? '') === a.ends_at.getTime()
    if (!same) await api.patchEvent(token, c.calendar_id, eventIdOf(a.id), content, event.etag)
  }

  const insert = async (c: Connection, token: string, a: Due): Promise<void> => {
    try {
      await api.insertEvent(token, c.calendar_id, eventIdOf(a.id), contentOf(c, a, ''))
    } catch (error) {
      // Ya estaba: un envío anterior llegó aunque no nos enteramos, o se había borrado.
      if (isStatus(error, 409)) return update(c, token, a)
      if (gone(error)) throw new ReconnectNeeded('calendar_gone')
      throw error
    }
  }

  const push = async (c: Connection, token: string, a: Due): Promise<void> => {
    if (!a.wanted) {
      await api.deleteEvent(token, c.calendar_id, eventIdOf(a.id)).catch((error: unknown) => {
        if (!gone(error)) throw error
      })
      return
    }
    if (!a.known) return insert(c, token, a)
    try {
      await update(c, token, a)
    } catch (error) {
      if (!gone(error)) throw error
      await insert(c, token, a)
    }
  }

  /** Antes de enviar: si la respuesta se pierde, después se sabe que puede haber quedado en Google. */
  const announce = (c: Connection, a: Due) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        `INSERT INTO google_event_links (organization_id, connection_id, appointment_id, in_google) VALUES ($1, $2, $3, true)
         ON CONFLICT (organization_id, connection_id, appointment_id) DO UPDATE SET in_google = true`,
        [c.organization_id, c.id, a.id],
      ))

  const settle = (c: Connection, a: Due) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        `UPDATE google_event_links SET in_google = $4, appointment_version = $5, patient_version = $6, profile = $7, attempts = 0, next_attempt_at = NULL
         WHERE organization_id = $1 AND connection_id = $2 AND appointment_id = $3`,
        [c.organization_id, c.id, a.id, a.wanted, a.version, a.patient_version, c.profile],
      ))

  const postpone = (c: Connection, a: Due) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        `UPDATE google_event_links SET attempts = attempts + 1,
           next_attempt_at = now() + least(interval '30 seconds' * power(2, least(attempts, 10)), interval '1 hour')
         WHERE organization_id = $1 AND connection_id = $2 AND appointment_id = $3`,
        [c.organization_id, c.id, a.id],
      ))

  /** Un código por línea, sin datos del turno ni de la cuenta. */
  const log = (c: Connection, error: string) =>
    console.error(JSON.stringify({ level: 'error', event: 'google_sync', connection: c.id, error }))

  const finish = (c: Connection, error: string | null, reconnect = false) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        // Solo si sigue siendo la misma autorización: pudo volver a conectarse mientras tanto.
        `UPDATE google_connections SET lease_until = NULL, last_error = $3,
           last_sync_at = CASE WHEN $3::text IS NULL THEN now() ELSE last_sync_at END,
           status = CASE WHEN $4 AND refresh_token = $5 THEN 'needs_reconnect' ELSE status END
         WHERE organization_id = $1 AND id = $2`,
        [c.organization_id, c.id, error, reconnect, c.refresh_token],
      ))

  /** Devuelve si conviene volver a mirar: algo pudo cambiar mientras se enviaba. */
  const runConnection = async (organizationId: string, connectionId: string, until: number): Promise<boolean> => {
    const c = await inOrganization(organizationId, async (db) => {
      const { rows } = await db.query<Connection>(
        `SELECT g.organization_id, g.id, g.calendar_id, g.profile, g.app_url, g.refresh_token, o.slug, o.time_zone
         FROM google_connections g JOIN organizations o ON o.id = g.organization_id
         WHERE g.organization_id = $1 AND g.id = $2 AND g.status = 'connected'`,
        [organizationId, connectionId],
      )
      return rows[0]
    })
    if (!c) return false
    let failed: string | null = null
    try {
      const token = await api.accessToken(vault.open(c.refresh_token, c.id)).catch((error: unknown) => {
        if (error instanceof GoogleError && error.reason === 'invalid_grant') throw new ReconnectNeeded('access_revoked')
        throw error
      })
      for (let due = await findDue(c); due.length; due = await findDue(c)) {
        for (const a of due) {
          if (Date.now() > until) {
            await finish(c, failed)
            return false
          }
          try {
            if (a.wanted) await announce(c, a)
            await push(c, token, a)
            await settle(c, a)
          } catch (error) {
            if (!(error instanceof GoogleError)) throw error
            if (error.reason === 'insufficientPermissions') throw new ReconnectNeeded('access_revoked')
            await postpone(c, a)
            failed = error.reason
            if (stopsRun(error)) throw error
            log(c, error.message)
          }
        }
      }
      await finish(c, failed)
      return true
    } catch (error) {
      const code = error instanceof GoogleError || error instanceof ReconnectNeeded ? error.message : 'server_error'
      log(c, code)
      await finish(c, code, error instanceof ReconnectNeeded)
      if (error instanceof GoogleError || error instanceof ReconnectNeeded) return false
      throw error
    }
  }

  return {
    api,
    vault,
    /** Envía lo pendiente, de una institución o de todas. Repetirlo o correrlo a la vez no duplica nada. */
    async run(organizationId?: string): Promise<void> {
      const until = Date.now() + RUN_MS
      for (let again = true; again && Date.now() < until; ) {
        const claimed = await transaction(pool, 'app_worker', (db) =>
          db.query<{ organization_id: string; connection_id: string }>('SELECT * FROM claim_google_sync($1)', [organizationId ?? null]))
        again = false
        // Una que falla no frena a las demás.
        for (const r of claimed.rows) {
          again = (await runConnection(r.organization_id, r.connection_id, until).catch(() => false)) || again
        }
      }
    },
    /** El permiso guardado, para retirarlo al desconectar. */
    savedToken: (organizationId: string, connectionId: string): Promise<string | null> =>
      inOrganization(organizationId, async (db) => {
        const { rows } = await db.query<{ refresh_token: Buffer | null }>(
          'SELECT refresh_token FROM google_connections WHERE organization_id = $1 AND id = $2', [organizationId, connectionId],
        )
        return rows[0]?.refresh_token ? vault.open(rows[0].refresh_token, connectionId) : null
      }),
  }
}
export type CalendarSync = ReturnType<typeof createCalendarSync>
