import { looksLikeBlock } from '@/modules/reconciliation/domain/suggest'
import type { Client } from '../db'
import type { GoogleCalendarEvent } from './api'

const HOUR = 3_600_000
export const DAY = 24 * HOUR
/** Hasta cuándo se leen turnos, y hasta cuándo lo que se repite. La lectura completa diaria corre la ventana. */
export const HORIZON_MS = 400 * DAY
const REPEATED_HORIZON_MS = 90 * DAY
/** Más largo que esto no es un turno. */
const LONGEST_VISIT_MS = 8 * HOUR
const MAX_TITLE = 300

export interface ReceivingConnection {
  organization_id: string
  id: string
  professional_id: string
}

interface LinkedRow {
  id: string
  kind: 'appointment' | 'block'
  starts_at: Date
  ends_at: Date
  attention: string
  confirmation: string
  deposit: string
  origin: 'app' | 'google'
  original_text: string | null
  patient_id: string | null
  version: number
  in_google: boolean
  appointment_version: number
  etag: string | null
  summary: string | null
  base_starts_at: Date | null
  base_ends_at: Date | null
  review: 'moved' | 'deleted' | null
  removed: boolean
}

interface Interval {
  start: Date
  end: Date
}

const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime()
const titleOf = (e: GoogleCalendarEvent) => e.summary?.trim().slice(0, MAX_TITLE) || 'Sin título'

/** El intervalo del evento, o nada si es de todo el día o no dura. */
function intervalOf(e: GoogleCalendarEvent): Interval | null {
  const start = new Date(e.start?.dateTime ?? NaN)
  const end = new Date(e.end?.dateTime ?? NaN)
  return end > start ? { start, end } : null
}

/** Solo lo que cambió, para la auditoría. Sin el texto, que puede nombrar a la paciente. */
const record = (db: Client, organizationId: string, id: string, action: string, changes: object) =>
  db.query(
    `INSERT INTO audit_events (organization_id, source, action, resource_type, resource_id, changes) VALUES ($1, 'google', $2, 'appointment', $3, $4)`,
    [organizationId, action, id, JSON.stringify(changes)],
  )

const OVERLAPS = `EXISTS (SELECT 1 FROM appointments o WHERE o.organization_id = $1 AND o.professional_id = $2 AND o.id <> $3::uuid
  AND o.attention <> 'cancelled' AND o.starts_at < $5::timestamptz AND o.ends_at > $4::timestamptz)`

/**
 * Aplica un evento leído de Google. La versión ya procesada se ignora, así que recibirlo diez veces es igual que una.
 * Un horario encimado se guarda igual y queda marcado para revisar: lo anotado no se pierde.
 */
export async function receiveEvent(db: Client, c: ReceivingConnection, e: GoogleCalendarEvent, now: Date): Promise<void> {
  const key = [c.organization_id, c.id, e.id]
  const { rows } = await db.query<LinkedRow>(
    `SELECT a.id, a.kind, a.starts_at, a.ends_at, a.attention, a.confirmation, a.deposit, a.origin, a.original_text, a.patient_id, a.version,
       l.in_google, l.appointment_version, l.etag, l.summary, l.base_starts_at, l.base_ends_at, l.review, l.removed
     FROM google_event_links l JOIN appointments a ON a.organization_id = l.organization_id AND a.id = l.appointment_id
     WHERE l.organization_id = $1 AND l.connection_id = $2 AND l.event_id = $3 FOR UPDATE`,
    key,
  )
  const a = rows[0]
  if (!a) return create(db, c, e, now)
  if (a.etag === e.etag) return

  const link = (set: string, ...values: unknown[]) =>
    db.query(
      `UPDATE google_event_links SET etag = $4, ${set} WHERE organization_id = $1 AND connection_id = $2 AND event_id = $3`,
      [...key, e.etag, ...values],
    )
  /** No se acepta lo de Google: el turno vuelve a enviarse como está acá. */
  const sendAgain = 'appointment_version = 0, attempts = 0, next_attempt_at = NULL'
  const change = async (set: string, ...values: unknown[]) =>
    db.query(`UPDATE appointments SET updated_by = NULL, ${set} WHERE organization_id = $1 AND id = $2`, [c.organization_id, a.id, ...values])
  const isBlock = a.kind === 'block'
  const settled = a.ends_at < now || ['in_consultation', 'attended', 'no_show'].includes(a.attention)

  if (e.status === 'cancelled') {
    // Lo borró la propia app, o ya estaba cancelado acá.
    if (!a.in_google || a.attention === 'cancelled') return void (await link('in_google = false'))
    // Lo que ya pasó se conserva. Solo deja de estar en Google.
    if (!isBlock && settled) return void (await link('in_google = false, review = NULL, review_starts_at = NULL, review_ends_at = NULL, appointment_version = $5', a.version))
    const clear = a.attention === 'scheduled' && a.confirmation !== 'confirmed' && a.deposit !== 'received' && !a.review &&
      a.version === a.appointment_version
    if (!isBlock && !clear) {
      return void (await link(`review = 'deleted', review_starts_at = NULL, review_ends_at = NULL`))
    }
    await change(`attention = 'cancelled', overlap_review = false`)
    await record(db, c.organization_id, a.id, 'appointments.cancel', { attention: [a.attention, 'cancelled'] })
    return void (await link('in_google = false, removed = true'))
  }

  const next = intervalOf(e)
  // Pasó a «todo el día»: no se sabe a qué hora viene, así que vale lo de acá.
  if (!next) return void (await link(`in_google = true, summary = $5, ${sendAgain}`, e.summary ?? ''))

  const restored = a.attention === 'cancelled' && a.removed
  if (a.attention === 'cancelled' && !restored) return void (await link(`in_google = true, ${sendAgain}`))

  const current = { start: a.starts_at, end: a.ends_at }
  const matches = same(next.start, current.start) && same(next.end, current.end)
  const movedThere = a.base_starts_at !== null && !(same(next.start, a.base_starts_at) && same(next.end, a.base_ends_at))
  const movedHere = a.base_starts_at !== null && !(same(current.start, a.base_starts_at) && same(current.end, a.base_ends_at))
  if (!matches && movedThere && movedHere && !restored && !isBlock && !settled) {
    return void (await link(`in_google = true, summary = $5, review = 'moved', review_starts_at = $6, review_ends_at = $7`, e.summary ?? '', next.start, next.end))
  }

  const move = !matches && (restored || (movedThere && !settled) || isBlock)
  // Corregir lo anotado vale mientras nadie eligió paciente. Lo que escribió la app en el título no cuenta.
  const retitle = a.origin === 'google' && !a.patient_id && e.summary !== a.summary && titleOf(e) !== a.original_text
  if (move || retitle || restored) {
    const to = move ? next : current
    await db.query(
      `UPDATE appointments SET updated_by = NULL, starts_at = $4::timestamptz, ends_at = $5::timestamptz, original_text = coalesce($6, original_text),
         attention = CASE WHEN $7::boolean THEN 'scheduled' ELSE attention END, overlap_review = ${OVERLAPS}
       WHERE organization_id = $1 AND id = $3`,
      [c.organization_id, c.professional_id, a.id, to.start, to.end, retitle ? titleOf(e) : null, restored],
    )
    await record(db, c.organization_id, a.id, 'appointments.update', {
      ...(move && { start: [current.start, next.start], end: [current.end, next.end] }),
      ...(restored && { attention: ['cancelled', 'scheduled'] }),
      ...(retitle && { originalText: true }),
    })
  }
  await link(
    `in_google = true, removed = false, summary = $5, base_starts_at = $6, base_ends_at = $7, review = NULL, review_starts_at = NULL, review_ends_at = NULL
       ${!matches && !move ? `, ${sendAgain}` : ''}`,
    e.summary ?? '', next.start, next.end,
  )
}

/** Un evento nuevo ocupa su horario. Si parece una reserva, es un turno por completar; si no, se pregunta qué es. */
async function create(db: Client, c: ReceivingConnection, e: GoogleCalendarEvent, now: Date): Promise<void> {
  const at = intervalOf(e)
  if (e.status === 'cancelled' || !at || e.transparency === 'transparent' || at.end.getTime() < now.getTime() - DAY) return
  const repeated = Boolean(e.recurringEventId)
  if (at.start.getTime() > now.getTime() + (repeated ? REPEATED_HORIZON_MS : HORIZON_MS)) return
  const title = titleOf(e)
  const isBlock = repeated || looksLikeBlock(title) || at.end.getTime() - at.start.getTime() > LONGEST_VISIT_MS
  const { rows } = await db.query<{ id: string; version: number }>(
    `INSERT INTO appointments (id, organization_id, professional_id, starts_at, ends_at, original_text, kind, origin, overlap_review)
     SELECT $3::uuid, $1::uuid, $2::uuid, $4::timestamptz, $5::timestamptz, $6, $7::booking_kind, 'google', ${OVERLAPS} RETURNING id, version`,
    [c.organization_id, c.professional_id, crypto.randomUUID(), at.start, at.end, title, isBlock ? 'block' : 'appointment'],
  )
  const { id, version } = rows[0]!
  await db.query(
    `INSERT INTO google_event_links (organization_id, connection_id, event_id, appointment_id, in_google, etag, summary, base_starts_at, base_ends_at,
       classified, appointment_version, profile)
     SELECT $1, $2, $3, $4, true, $5, $6, $7, $8, $9, $10, profile FROM google_connections WHERE organization_id = $1 AND id = $2`,
    [c.organization_id, c.id, e.id, id, e.etag, e.summary ?? '', at.start, at.end, repeated, version],
  )
  await record(db, c.organization_id, id, 'appointments.create', { start: [null, at.start], end: [null, at.end] })
}
