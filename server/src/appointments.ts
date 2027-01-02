import { HttpProblem } from '@/core/http/problem'
import { dayRange, localDateOf, localTimeOf, type Instant } from '@/core/time'
import { checkInterval, findSlots, nearestSlots, type AvailabilityContext } from '@/modules/agenda/domain/availability'
import { completenessOf } from '@/modules/agenda/domain/completeness'
import type { Appointment, AppointmentView, AvailabilityWarning, SlotTakenDetails } from '@/modules/agenda/types'
import type { Professional, Service } from '@/modules/catalog/types'
import { patientName } from '@/modules/patients/types'
import type { Access } from './access'
import { isUuid } from './db'
import { audit, diff } from './http'
import { getPatient } from './patients'

interface AppointmentRow {
  id: string
  organization_id: string
  professional_id: string
  patient_id: string | null
  service_id: string | null
  starts_at: Date
  ends_at: Date
  original_text: string | null
  admin_note: string | null
  contact_preference: Appointment['contactPreference'] | null
  origin: Appointment['origin']
  confirmation: Appointment['confirmation']
  attention: Appointment['attention']
  deposit: Appointment['deposit']
  deposit_amount_cents: number | null
  deposit_recorded_at: Date | null
  version: number
  created_at: Date
  updated_at: Date
  patient_first_name: string | null
  patient_last_name: string | null
  patient_phone: string | null
  service_name: string | null
  sync?: Appointment['sync'] | null
  overlap_review?: boolean
  google_review?: { kind: 'moved' | 'deleted'; start: string | null; end: string | null } | null
}

/** Sin Google conectado, o si el turno no va a Google, `sync` no se informa. */
const toAppointment = (r: AppointmentRow): Appointment => ({
  id: r.id,
  organizationId: r.organization_id,
  professionalId: r.professional_id,
  patientId: r.patient_id ?? undefined,
  serviceId: r.service_id ?? undefined,
  start: r.starts_at.toISOString(),
  end: r.ends_at.toISOString(),
  originalText: r.original_text ?? '',
  administrativeNote: r.admin_note ?? undefined,
  contactPreference: r.contact_preference ?? undefined,
  origin: r.origin,
  confirmation: r.confirmation,
  deposit: r.deposit,
  depositAmountCents: r.deposit_amount_cents ?? undefined,
  depositRecordedAt: r.deposit_recorded_at?.toISOString(),
  attention: r.attention,
  sync: r.sync ?? undefined,
  version: r.version,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
})

const reviewOf = (review: AppointmentRow['google_review']): AppointmentView['googleReview'] => {
  if (!review) return undefined
  const { kind, start, end } = review
  return kind === 'moved' ? { kind, start: new Date(start!).toISOString(), end: new Date(end!).toISOString() } : { kind }
}

const toView = (r: AppointmentRow): AppointmentView => {
  const appointment = toAppointment(r)
  return {
    ...appointment,
    completeness: completenessOf(appointment),
    patient: r.patient_id
      ? {
          id: r.patient_id,
          firstName: r.patient_first_name ?? '',
          lastName: r.patient_last_name ?? undefined,
          phone: r.patient_phone ?? undefined,
        }
      : undefined,
    serviceName: r.service_name ?? undefined,
    overlaps: (r.overlap_review && r.attention !== 'cancelled') || undefined,
    googleReview: reviewOf(r.google_review),
  }
}

const VIEW = `SELECT a.*, p.first_name AS patient_first_name, p.last_name AS patient_last_name,
    p.phone AS patient_phone, s.name AS service_name,
    (SELECT CASE WHEN bool_or(g.review IS NOT NULL) THEN 'conflict' WHEN bool_or(g.pending AND g.attempts >= 3) THEN 'error' WHEN bool_or(g.pending) THEN 'pending'
                 WHEN count(*) > 0 THEN 'synced' END
     FROM google_sync g WHERE g.organization_id = a.organization_id AND g.appointment_id = a.id) AS sync,
    (SELECT json_build_object('kind', l.review, 'start', l.review_starts_at, 'end', l.review_ends_at)
     FROM google_sync g JOIN google_event_links l
       ON l.organization_id = g.organization_id AND l.connection_id = g.connection_id AND l.appointment_id = g.appointment_id
     WHERE g.organization_id = a.organization_id AND g.appointment_id = a.id AND g.review IS NOT NULL LIMIT 1) AS google_review
  FROM appointments a
  LEFT JOIN patients p ON p.organization_id = a.organization_id AND p.id = a.patient_id
  LEFT JOIN services s ON s.organization_id = a.organization_id AND s.id = a.service_id
  WHERE a.organization_id = $1 AND a.kind = 'appointment'`

export interface AppointmentFilter {
  from: Instant
  to: Instant
  professionalId?: string
  patientId?: string
  includeCancelled?: boolean
}

export async function listAppointments({ db, organization }: Access, filter: AppointmentFilter): Promise<AppointmentView[]> {
  const { rows } = await db.query<AppointmentRow>(
    `${VIEW} AND a.starts_at < $3 AND a.ends_at > $2
       AND ($4::uuid IS NULL OR a.professional_id = $4) AND ($5::uuid IS NULL OR a.patient_id = $5)
       AND ($6 OR a.attention <> 'cancelled')
     ORDER BY a.starts_at, a.id`,
    [organization.id, filter.from, filter.to, filter.professionalId ?? null, filter.patientId ?? null, filter.includeCancelled ?? false],
  )
  return rows.map(toView)
}

const notFound = () => new HttpProblem('not_found', 'No encontramos ese turno')

export async function getAppointment({ db, organization }: Access, id: string): Promise<AppointmentView> {
  const { rows } = isUuid(id) ? await db.query<AppointmentRow>(`${VIEW} AND a.id = $2`, [organization.id, id]) : { rows: [] }
  if (!rows[0]) throw notFound()
  return toView(rows[0])
}

/** Lee el turno y lo retiene: otro cambio sobre el mismo espera a que termine este. */
export async function lockAppointment(access: Access, id: string): Promise<Appointment> {
  const { rows } = isUuid(id)
    ? await access.db.query<AppointmentRow>(
        `SELECT * FROM appointments WHERE organization_id = $1 AND id = $2 AND kind = 'appointment' FOR UPDATE`,
        [access.organization.id, id],
      )
    : { rows: [] }
  if (!rows[0]) throw notFound()
  return toAppointment(rows[0])
}

// ---- Catálogo

export async function listProfessionals({ db, organization }: Access, id?: string): Promise<Professional[]> {
  const { rows } = await db.query<{
    id: string
    display_name: string
    user_id: string | null
    hours: { weekday: number; from: string; to: string }[]
  }>(
    `SELECT p.id, p.display_name, m.user_id,
       coalesce((SELECT json_agg(json_build_object(
           -- La app cuenta desde domingo = 0; la base, desde lunes = 1.
           'weekday', h.weekday % 7, 'from', to_char(h.starts_at, 'HH24:MI'), 'to', to_char(h.ends_at, 'HH24:MI'))
           ORDER BY h.weekday, h.starts_at)
         FROM working_hours h WHERE h.organization_id = p.organization_id AND h.professional_id = p.id), '[]') AS hours
     FROM professionals p
     LEFT JOIN memberships m ON m.organization_id = p.organization_id AND m.id = p.membership_id
     WHERE p.organization_id = $1 AND p.active AND ($2::uuid IS NULL OR p.id = $2)
     -- Por antigüedad: recepción abre la agenda de la primera, y sumar a alguien no se la cambia.
     ORDER BY m.created_at NULLS FIRST, p.display_name, p.id`,
    [organization.id, id ?? null],
  )
  return rows.map((r) => ({
    id: r.id, organizationId: organization.id, userId: r.user_id ?? undefined, name: r.display_name, workingHours: r.hours,
  }))
}

export async function listServices({ db, organization }: Access, id?: string): Promise<Service[]> {
  const { rows } = await db.query<{ id: string; name: string; default_duration_min: number; aliases: string[] }>(
    `SELECT s.id, s.name, s.default_duration_min,
       ARRAY(SELECT alias FROM service_aliases a
             WHERE a.organization_id = s.organization_id AND a.service_id = s.id ORDER BY alias) AS aliases
     FROM services s WHERE s.organization_id = $1 AND s.active AND ($2::uuid IS NULL OR s.id = $2)
     ORDER BY normalize_text(s.name) COLLATE "C", s.id`,
    [organization.id, id ?? null],
  )
  return rows.map((r) => ({
    id: r.id, organizationId: organization.id, name: r.name, durationMin: r.default_duration_min, aliases: r.aliases,
  }))
}

export async function assertService(access: Access, serviceId: string | null | undefined) {
  if (!serviceId) return
  const found = isUuid(serviceId) && (await listServices(access, serviceId)).length > 0
  if (!found) throw new HttpProblem('validation', 'Elegí un servicio de este consultorio')
}

// ---- Disponibilidad

type SlotOf = Pick<Appointment, 'professionalId' | 'start' | 'end'> & { id?: string }

export async function availabilityContext(
  access: Access,
  professionalId: string,
  from: Instant,
  to: Instant,
  excludeAppointmentId?: string,
): Promise<AvailabilityContext> {
  const professional = isUuid(professionalId) ? (await listProfessionals(access, professionalId))[0] : undefined
  if (!professional) throw new HttpProblem('validation', 'Elegí un profesional de este consultorio')
  // Incluye los bloqueos, que comparten tabla con los turnos.
  const { rows } = await access.db.query<Pick<AppointmentRow, 'id' | 'starts_at' | 'ends_at' | 'attention'>>(
    `SELECT id, starts_at, ends_at, attention FROM appointments
     WHERE organization_id = $1 AND professional_id = $2 AND starts_at < $4 AND ends_at > $3 AND attention <> 'cancelled'`,
    [access.organization.id, professionalId, from, to],
  )
  return {
    timezone: access.organization.timezone,
    workingHours: professional.workingHours,
    appointments: rows.map((r) => ({
      id: r.id, start: r.starts_at.toISOString(), end: r.ends_at.toISOString(), attention: r.attention,
    })),
    // Otros calendarios llegan con la conexión a Google.
    events: [],
    now: new Date().toISOString(),
    excludeAppointmentId,
  }
}

/**
 * Comprueba el horario y ofrece alternativas. Da un mensaje útil; quien impide la doble
 * reserva es la base, aunque dos pedidos pasen por acá al mismo tiempo.
 */
export async function assertFree(access: Access, slot: SlotOf): Promise<AvailabilityWarning[]> {
  const tz = access.organization.timezone
  const date = localDateOf(slot.start, tz)
  const week = dayRange(date, tz, 7)
  const to = slot.end > week.to ? slot.end : week.to
  const ctx = await availabilityContext(access, slot.professionalId, week.from, to, slot.id)
  const { blocked, warnings } = checkInterval(slot, ctx)
  if (blocked) {
    const durationMin = (Date.parse(slot.end) - Date.parse(slot.start)) / 60_000
    const details: SlotTakenDetails = {
      alternatives: nearestSlots(findSlots({ from: date, days: 7, durationMin }, ctx), slot.start, tz),
    }
    throw new HttpProblem('slot_taken', 'Ese horario ya está ocupado', details)
  }
  return warnings
}

/** Otros turnos vigentes de la misma paciente ese día: puede ser el mismo, anotado dos veces. */
export async function sameDayAppointments(
  access: Access,
  slot: Pick<Appointment, 'start' | 'patientId'> & { id?: string },
): Promise<AppointmentView[]> {
  if (!slot.patientId) return []
  const tz = access.organization.timezone
  const day = dayRange(localDateOf(slot.start, tz), tz)
  return (await listAppointments(access, { ...day, patientId: slot.patientId })).filter((a) => a.id !== slot.id)
}

export async function samePatientWarnings(
  access: Access,
  slot: Parameters<typeof sameDayAppointments>[1],
): Promise<AvailabilityWarning[]> {
  return (await sameDayAppointments(access, slot)).map((a) => ({
    kind: 'same_patient',
    message: `${patientName(a.patient!)} ya tiene turno ese día: ${localTimeOf(a.start, access.organization.timezone)}, ${a.serviceName ?? (a.originalText || 'sin servicio')}`,
  }))
}

export const assertAccepted = (warnings: AvailabilityWarning[], acceptWarnings: boolean) => {
  if (warnings.length && !acceptWarnings) {
    throw new HttpProblem('availability_warning', 'Revisá este horario antes de reservar', { warnings })
  }
}

// ---- Guardar

const AUDITED = [
  'professionalId', 'start', 'end', 'patientId', 'serviceId', 'administrativeNote', 'contactPreference', 'confirmation',
  'attention', 'deposit', 'depositAmountCents',
] as const satisfies (keyof Appointment)[]

/** Avisa a los módulos encendidos, en la misma transacción. Solo lleva identificadores. */
const emit = ({ db }: Access, type: string, a: Appointment) =>
  db.query('SELECT emit_event($1, $2, $3)', [type, a.id, JSON.stringify({ version: a.version })])

export type NewAppointment = Pick<
  Appointment,
  'professionalId' | 'start' | 'end' | 'originalText' | 'patientId' | 'serviceId' | 'administrativeNote'
  | 'contactPreference' | 'deposit' | 'depositAmountCents'
>

export async function insertAppointment(access: Access, a: NewAppointment): Promise<string> {
  const { rows } = await access.db.query<AppointmentRow>(
    `INSERT INTO appointments (organization_id, professional_id, starts_at, ends_at, original_text, patient_id, service_id,
       admin_note, contact_preference, deposit, deposit_amount_cents, deposit_recorded_at, deposit_recorded_by,
       completed_at, completed_by, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
       CASE WHEN $10::deposit_status = 'received' THEN now() END, CASE WHEN $10::deposit_status = 'received' THEN $12::uuid END,
       CASE WHEN $6::uuid IS NOT NULL AND $7::uuid IS NOT NULL THEN now() END,
       CASE WHEN $6::uuid IS NOT NULL AND $7::uuid IS NOT NULL THEN $12::uuid END, $12, $12)
     RETURNING *`,
    [
      access.organization.id, a.professionalId, a.start, a.end, a.originalText, a.patientId ?? null, a.serviceId ?? null,
      a.administrativeNote ?? null, a.contactPreference ?? null, a.deposit, a.depositAmountCents ?? null, access.userId,
    ],
  )
  const saved = toAppointment(rows[0]!)
  await audit(access, 'appointments.create', { type: 'appointment', id: saved.id }, diff({} as Appointment, saved, AUDITED))
  await emit(access, 'AppointmentCreated', saved)
  return saved.id
}

/** Comprueba todo lo necesario para reservar y guarda el turno. */
export async function bookAppointment(access: Access, a: NewAppointment, acceptWarnings: boolean): Promise<string> {
  if (a.patientId) await getPatient(access, a.patientId)
  await assertService(access, a.serviceId)
  assertAccepted([...(await assertFree(access, a)), ...(await samePatientWarnings(access, a))], acceptWarnings)
  return insertAppointment(access, a)
}

/** Guarda un turno retenido con `lockAppointment`. Versión y fechas las pone la base. */
export async function saveAppointment(access: Access, current: Appointment, next: Appointment, action: string): Promise<AppointmentView> {
  const complete = Boolean(next.patientId && next.serviceId)
  const relinked = next.patientId !== current.patientId || next.serviceId !== current.serviceId
  const { rows } = await access.db.query<AppointmentRow>(
    `UPDATE appointments SET professional_id = $3, starts_at = $4, ends_at = $5, patient_id = $6, service_id = $7,
       admin_note = $8, contact_preference = $9, confirmation = $10, attention = $11,
       deposit = $12, deposit_amount_cents = $13,
       deposit_recorded_at = $14, deposit_recorded_by = CASE WHEN $15 THEN $16::uuid WHEN $14::timestamptz IS NULL THEN NULL ELSE deposit_recorded_by END,
       completed_at = CASE WHEN NOT $17 THEN NULL WHEN $18 THEN now() ELSE coalesce(completed_at, now()) END,
       completed_by = CASE WHEN NOT $17 THEN NULL WHEN $18 THEN $16::uuid ELSE coalesce(completed_by, $16::uuid) END,
       -- Un horario nuevo ya se comprobó: deja de estar encimado.
       overlap_review = overlap_review AND $11::attention_status <> 'cancelled'
         AND (professional_id, starts_at, ends_at) = ($3::uuid, $4::timestamptz, $5::timestamptz),
       updated_by = $16
     WHERE organization_id = $1 AND id = $2 RETURNING *`,
    [
      access.organization.id, current.id, next.professionalId, next.start, next.end, next.patientId ?? null,
      next.serviceId ?? null, next.administrativeNote ?? null, next.contactPreference ?? null, next.confirmation,
      next.attention, next.deposit, next.depositAmountCents ?? null, next.depositRecordedAt ?? null,
      next.deposit === 'received' && current.deposit !== 'received', access.userId, complete, relinked,
    ],
  )
  const saved = toAppointment(rows[0]!)
  await audit(access, action, { type: 'appointment', id: saved.id }, diff(current, saved, AUDITED))
  await emit(access, saved.attention === 'cancelled' && current.attention !== 'cancelled' ? 'AppointmentCancelled' : 'AppointmentUpdated', saved)
  return getAppointment(access, saved.id)
}
