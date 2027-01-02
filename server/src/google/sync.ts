import { localDateOf } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { ownNotes, projectToGoogle, type GoogleProfile } from '@/modules/reconciliation/domain/googleProjection'
import { pgCode, transaction, type Client, type Pool } from '../db'
import { GoogleError, type EventContent, type GoogleApi, type GoogleCalendarEvent } from './api'
import { DAY, HORIZON_MS, receiveEvent } from './receive'
import type { Vault } from './vault'

/** Un pedido no espera más que esto; lo que falte sale en el siguiente. */
const RUN_MS = 25_000
const BATCH = 20
/** Se muestra en Google, en los datos del calendario. */
export const CALENDAR_NOTE =
  'Lo comparte la app del consultorio. Los turnos que anotes acá aparecen en la app para completarlos, y los de la app aparecen acá.'

interface Due {
  id: string
  wanted: boolean
  version: number
  patient_version: number | null
  attempts: number
  known: boolean
  event_id: string
  etag: string | null
  origin: Appointment['origin']
  original_text: string | null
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
  professional_id: string
  calendar_id: string
  sync_token: string | null
  listed_at: Date | null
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

export function createCalendarSync(pool: Pool, api: GoogleApi, vault: Vault, clock: () => Date = () => new Date()) {
  const inOrganization = <T>(organizationId: string, operation: (db: Client) => Promise<T>) =>
    transaction(pool, 'app_worker', async (db) => {
      await db.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId])
      return operation(db)
    })

  const findDue = (c: Connection) =>
    inOrganization(c.organization_id, async (db) => {
      const { rows } = await db.query<Due>(
        `SELECT a.id, s.wanted, a.version, p.version AS patient_version, s.attempts, l.appointment_id IS NOT NULL AS known,
           coalesce(l.event_id, replace(a.id::text, '-', '')) AS event_id, l.etag, a.origin, a.original_text,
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
        // Lo anotado en la app puede nombrar el tratamiento: no sale. Lo que vino de Google ya estaba allá.
        originalText: a.origin === 'google' ? (a.original_text ?? '') : '', origin: a.origin,
      },
      patient: a.patient_id ? { firstName: a.first_name ?? '', lastName: a.last_name ?? undefined } : undefined,
      currentDescription,
      link: `${c.app_url}/o/${c.slug}/agenda?fecha=${localDateOf(start, c.time_zone)}&turno=${a.id}`,
      profile: c.profile,
    })
    const managed = description !== ownNotes(currentDescription)
    return { summary, description, start: { dateTime: start }, end: { dateTime: end }, status: 'confirmed', ...(managed && { visibility: 'private' }) }
  }

  const receive = (c: Connection, event: GoogleCalendarEvent) =>
    inOrganization(c.organization_id, (db) => receiveEvent(db, c, event, clock()))

  /** Deja el evento como el turno, respetando lo que la persona anotó en él. Nada si antes hay que mirar un cambio de Google. */
  const update = async (c: Connection, token: string, a: Due): Promise<GoogleCalendarEvent | undefined> => {
    const event = await api.getEvent(token, c.calendar_id, a.event_id)
    if (a.etag && event.etag !== a.etag) {
      // Cambió después de la última lectura: primero se incorpora, y el turno se vuelve a mirar.
      await receive(c, event)
      return undefined
    }
    const content = contentOf(c, a, event.description ?? '')
    const same = event.status !== 'cancelled' && (event.summary ?? '') === content.summary && (event.description ?? '') === content.description &&
      (!content.visibility || event.visibility === content.visibility) &&
      Date.parse(event.start?.dateTime ?? '') === a.starts_at.getTime() && Date.parse(event.end?.dateTime ?? '') === a.ends_at.getTime()
    if (same) return event
    if (event.start?.date) {
      content.start.date = null
      content.end.date = null
    }
    return api.patchEvent(token, c.calendar_id, a.event_id, content, event.etag)
  }

  const insert = async (c: Connection, token: string, a: Due): Promise<GoogleCalendarEvent | undefined> => {
    try {
      return await api.insertEvent(token, c.calendar_id, a.event_id, contentOf(c, a, ''))
    } catch (error) {
      // Ya estaba: un envío anterior llegó aunque no nos enteramos, o se había borrado.
      if (isStatus(error, 409)) return update(c, token, a)
      if (gone(error)) throw new ReconnectNeeded('calendar_gone')
      throw error
    }
  }

  const push = async (c: Connection, token: string, a: Due): Promise<GoogleCalendarEvent | 'deleted' | undefined> => {
    if (!a.wanted) {
      await api.deleteEvent(token, c.calendar_id, a.event_id).catch((error: unknown) => {
        if (!gone(error)) throw error
      })
      return 'deleted'
    }
    if (!a.known) return insert(c, token, a)
    try {
      return await update(c, token, a)
    } catch (error) {
      if (!gone(error)) throw error
      return insert(c, token, a)
    }
  }

  /** Antes de enviar: si la respuesta se pierde, después se sabe que puede haber quedado en Google. */
  const announce = (c: Connection, a: Due) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        `INSERT INTO google_event_links (organization_id, connection_id, appointment_id, event_id, in_google) VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (organization_id, connection_id, appointment_id) DO UPDATE SET in_google = true`,
        [c.organization_id, c.id, a.id, a.event_id],
      ))

  const settle = (c: Connection, a: Due, event: GoogleCalendarEvent | null) =>
    inOrganization(c.organization_id, (db) =>
      db.query(
        `UPDATE google_event_links SET in_google = $4, appointment_version = $5, patient_version = $6, profile = $7, attempts = 0, next_attempt_at = NULL,
           etag = $8, summary = $9, base_starts_at = $10, base_ends_at = $11, review = NULL, review_starts_at = NULL, review_ends_at = NULL, removed = false
         WHERE organization_id = $1 AND connection_id = $2 AND appointment_id = $3`,
        [c.organization_id, c.id, a.id, a.wanted, a.version, a.patient_version, c.profile, event?.etag ?? null, event?.summary ?? null, a.starts_at, a.ends_at],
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

  /**
   * Trae lo que cambió en Google desde la última lectura. Una vez por día, o si Google lo pide, lee todo de nuevo.
   * Lo que se corta a la mitad se retoma: cada evento guarda la versión que ya se procesó.
   */
  const receiveAll = async (c: Connection, token: string, until: number): Promise<'done' | 'partial' | 'failed'> => {
    const now = clock().getTime()
    const window = { timeMin: new Date(now - DAY).toISOString(), timeMax: new Date(now + HORIZON_MS).toISOString() }
    const readPages = async (query: { syncToken: string } | typeof window) => {
      const items: GoogleCalendarEvent[] = []
      for (let pageToken: string | undefined; ; ) {
        const page = await api.listEvents(token, c.calendar_id, query, pageToken)
        items.push(...page.items)
        pageToken = page.nextPageToken
        if (!pageToken) return { items, syncToken: page.nextSyncToken ?? null }
      }
    }
    const calendarGone = (error: unknown): never => {
      throw isStatus(error, 404) ? new ReconnectNeeded('calendar_gone') : error
    }
    let full = !c.sync_token || !c.listed_at || c.listed_at.getTime() < Date.now() - DAY
    let read
    try {
      read = await readPages(full ? window : { syncToken: c.sync_token! })
    } catch (error) {
      if (full || !isStatus(error, 410)) return calendarGone(error)
      full = true
      read = await readPages(window).catch(calendarGone)
    }

    const known = await inOrganization(c.organization_id, async (db) => {
      const { rows } = await db.query<{ event_id: string; etag: string | null; expected: boolean }>(
        `SELECT l.event_id, l.etag, l.in_google AND l.etag IS NOT NULL AND l.review IS DISTINCT FROM 'deleted'
             AND a.ends_at > $3 AND a.starts_at < $4 AS expected
         FROM google_event_links l JOIN appointments a ON a.organization_id = l.organization_id AND a.id = l.appointment_id
         WHERE l.organization_id = $1 AND l.connection_id = $2`,
        [c.organization_id, c.id, window.timeMin, window.timeMax],
      )
      return rows
    })
    const etags = new Map(known.map((k) => [k.event_id, k.etag]))
    const changed = read.items.filter((e) => etags.get(e.id) !== e.etag)
    if (full) {
      // Lo que debería estar y no vino: lo borraron, o lo movieron fuera de la ventana.
      const seen = new Set(read.items.map((e) => e.id))
      for (const { event_id: id } of known.filter((k) => k.expected && !seen.has(k.event_id))) {
        if (Date.now() > until) return 'partial'
        changed.push(await api.getEvent(token, c.calendar_id, id).catch((error: unknown) => {
          if (gone(error)) return { id, etag: 'borrado', status: 'cancelled' }
          throw error
        }))
      }
    }
    let failed = false
    for (const event of changed) {
      if (Date.now() > until) return 'partial'
      await receive(c, event).catch((error: unknown) => {
        failed = true
        log(c, `receive ${error instanceof Error ? (pgCode(error) ?? error.name) : 'desconocido'}`)
      })
    }
    await inOrganization(c.organization_id, async (db) => {
      // Un turno encimado deja de estarlo cuando se mueve o se cancela el otro.
      await db.query(
        `UPDATE appointments a SET overlap_review = false
         WHERE a.organization_id = $1 AND a.professional_id = $2 AND a.overlap_review AND NOT EXISTS (
           SELECT 1 FROM appointments o WHERE o.organization_id = $1 AND o.professional_id = $2 AND o.id <> a.id
             AND o.attention <> 'cancelled' AND o.starts_at < a.ends_at AND o.ends_at > a.starts_at)`,
        [c.organization_id, c.professional_id],
      )
      if (failed) return
      await db.query(
        `UPDATE google_connections SET sync_token = $3, listed_at = CASE WHEN $4 THEN now() ELSE listed_at END
         WHERE organization_id = $1 AND id = $2 AND calendar_id = $5`,
        [c.organization_id, c.id, read.syncToken, full, c.calendar_id],
      )
    })
    // La nota de los calendarios creados antes decía que iba en un solo sentido.
    if (!c.listed_at) await api.describeCalendar(token, c.calendar_id, CALENDAR_NOTE).catch(() => undefined)
    return failed ? 'failed' : 'done'
  }

  /** Devuelve si conviene volver a mirar: algo pudo cambiar mientras se enviaba. */
  const runConnection = async (organizationId: string, connectionId: string, until: number): Promise<boolean> => {
    const c = await inOrganization(organizationId, async (db) => {
      const { rows } = await db.query<Connection>(
        `SELECT g.organization_id, g.id, g.professional_id, g.calendar_id, g.sync_token, g.listed_at, g.profile, g.app_url, g.refresh_token, o.slug, o.time_zone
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
      // Primero se lee: así un cambio hecho en Google no se pisa con lo que había acá.
      const received = await receiveAll(c, token, until)
      if (received === 'partial') {
        await finish(c, null)
        return false
      }
      if (received === 'failed') failed = 'receive_failed'
      for (let due = await findDue(c); due.length; due = await findDue(c)) {
        for (const a of due) {
          if (Date.now() > until) {
            await finish(c, failed)
            return false
          }
          try {
            if (a.wanted) await announce(c, a)
            const event = await push(c, token, a)
            if (event) await settle(c, a, event === 'deleted' ? null : event)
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
    /** Lee lo nuevo y envía lo pendiente, de una institución o de todas. Repetirlo o correrlo a la vez no duplica nada. */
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
