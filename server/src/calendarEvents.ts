import { HttpProblem } from '@/core/http/problem'
import type { Instant } from '@/core/time'
import type { CalendarEventView, CalendarSource } from '@/modules/agenda/types'
import { looksLikeBlock } from '@/modules/reconciliation/domain/suggest'
import type { ReconciliationEvent } from '@/modules/reconciliation/types'
import type { Access } from './access'
import { isUuid } from './db'
import { audit } from './http'

/** El único calendario que se lee: el que creó la app. Ocupa el horario y su título lo ve el equipo. */
export async function listCalendarSources({ db, organization }: Access): Promise<CalendarSource[]> {
  const { rows } = await db.query<{ id: string; calendar_name: string }>(
    `SELECT id, calendar_name FROM google_connections WHERE organization_id = $1 AND status <> 'disconnected' ORDER BY calendar_name, id`, [organization.id],
  )
  return rows.map((r) => ({ id: r.id, organizationId: organization.id, name: r.calendar_name, kind: 'practice', effect: 'block', visible: true }))
}

/** Lo que vino de Google y no es un turno, o todavía no se sabe. Comparte tabla con los turnos para ocupar el horario. */
export async function listCalendarEvents({ db, organization }: Access, { from, to }: { from: Instant; to: Instant }): Promise<ReconciliationEvent[]> {
  const { rows } = await db.query<{
    id: string; starts_at: Date; ends_at: Date; original_text: string | null; connection_id: string; calendar_name: string; classified: boolean
  }>(
    `SELECT a.id, a.starts_at, a.ends_at, a.original_text, g.id AS connection_id, g.calendar_name, coalesce(l.classified, true) AS classified
     FROM appointments a
     JOIN google_connections g ON g.organization_id = a.organization_id AND g.professional_id = a.professional_id
     LEFT JOIN google_event_links l ON l.organization_id = a.organization_id AND l.connection_id = g.id AND l.appointment_id = a.id
     WHERE a.organization_id = $1 AND a.kind = 'block' AND a.origin = 'google' AND a.attention <> 'cancelled' AND a.starts_at < $3 AND a.ends_at > $2
     ORDER BY a.starts_at, a.id`,
    [organization.id, from, to],
  )
  return rows.map((r) => {
    const title = r.original_text ?? 'Sin título'
    return {
      id: r.id, organizationId: organization.id, sourceId: r.connection_id, sourceName: r.calendar_name, sourceKind: 'practice', effect: 'block',
      start: r.starts_at.toISOString(), end: r.ends_at.toISOString(), allDay: false, title,
      classifiedAsBlock: r.classified, possibleBlock: looksLikeBlock(title),
    }
  })
}

export const asCalendarEvent = ({ classifiedAsBlock: _classified, possibleBlock: _possible, ...event }: ReconciliationEvent): CalendarEventView => event

interface EventRow {
  kind: 'appointment' | 'block'
  /** Nada se le cargó todavía: se puede volver a clasificar. */
  untouched: boolean
}

async function lockEvent({ db, organization }: Access, id: string): Promise<EventRow | undefined> {
  if (!isUuid(id)) return undefined
  const { rows } = await db.query<EventRow>(
    `SELECT kind, patient_id IS NULL AND service_id IS NULL AND attention = 'scheduled' AND deposit = 'pending' AND confirmation = 'not_requested' AS untouched
     FROM appointments WHERE organization_id = $1 AND id = $2 AND origin = 'google' AND attention <> 'cancelled' FOR UPDATE`,
    [organization.id, id],
  )
  return rows[0]
}

/** `null` deshace: vuelve a ser un evento sin clasificar. */
export async function classifyEvent(access: Access, id: string, as: EventRow['kind'] | null): Promise<void> {
  const row = await lockEvent(access, id)
  if (!row) {
    if (as === null) return
    throw new HttpProblem('not_found', 'No encontramos ese evento')
  }
  const kind = as ?? 'block'
  if (row.kind === 'appointment' && kind === 'block' && !row.untouched) {
    throw new HttpProblem('validation', 'Ese turno ya tiene cambios. Deshacelos antes de volver a clasificarlo.')
  }
  const { db, organization, userId } = access
  if (row.kind !== kind) {
    await db.query('UPDATE appointments SET kind = $3, updated_by = $4 WHERE organization_id = $1 AND id = $2', [organization.id, id, kind, userId])
  }
  await db.query('UPDATE google_event_links SET classified = $3 WHERE organization_id = $1 AND appointment_id = $2', [organization.id, id, as !== null])
  await audit(access, 'calendar.classify', { type: 'appointment', id }, { as })
}
