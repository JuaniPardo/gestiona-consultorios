import { canIn, hasPermission } from '@/core/auth/permissions'
import { HttpProblem } from '@/core/http/problem'
import type { Instant } from '@/core/time'
import type { Appointment, ContactPreference } from '@/modules/agenda/types'
import type { Assignee, FollowUp, FollowUpKind, FollowUpView } from '@/modules/followups/types'
import type { Access } from './access'
import { lockAppointment } from './appointments'
import { isUuid } from './db'
import { audit } from './http'

interface FollowUpRow {
  id: string
  organization_id: string
  patient_id: string
  encounter_id: string
  kind: FollowUpKind
  /** Como texto: una fecha sin hora no tiene zona horaria. */
  review_on: string
  status: FollowUp['status']
  appointment_id: string | null
  version: number
  created_at: Date
  updated_at: Date
  resolved_at: Date | null
  resolved_by: string | null
  responsible_user_id: string
  responsible_name: string
  reason: string | null
  first_name: string
  last_name: string | null
  phone: string | null
  interrupted: boolean
  linked_start: Date | null
  candidate_id: string | null
  candidate_start: Date | null
  contact_preference: ContactPreference | null
}

/**
 * Cada persona ve lo suyo y lo delegado a quien no tiene rol médico. El motivo sale solo si
 * además puede leer esa historia; sin eso, la base tampoco lo entrega.
 */
const VIEW = `SELECT f.*, f.review_on::text AS review_on, m.user_id AS responsible_user_id, u.full_name AS responsible_name,
    r.reason, p.first_name, p.last_name, p.phone, i.interrupted, linked.starts_at AS linked_start,
    candidate.id AS candidate_id, candidate.starts_at AS candidate_start, contact.contact_preference
  FROM follow_ups f
  CROSS JOIN LATERAL (SELECT $2 AND clinical.can_access_patient(f.patient_id) AS readable) access
  JOIN memberships m ON m.organization_id = f.organization_id AND m.id = f.responsible_membership_id
  JOIN users u ON u.id = m.user_id
  JOIN patients p ON p.organization_id = f.organization_id AND p.id = f.patient_id
  LEFT JOIN clinical.follow_up_reasons r ON access.readable AND r.organization_id = f.organization_id AND r.follow_up_id = f.id
  LEFT JOIN appointments linked ON linked.organization_id = f.organization_id AND linked.id = f.appointment_id
  -- El turno vinculado dejó de servir: se canceló, no vino o ahora es de otra paciente.
  CROSS JOIN LATERAL (SELECT f.status = 'scheduled'
    AND (linked.id IS NULL OR linked.attention IN ('cancelled', 'no_show') OR linked.patient_id IS DISTINCT FROM f.patient_id) AS interrupted) i
  LEFT JOIN LATERAL (SELECT a.id, a.starts_at FROM appointments a
    WHERE a.organization_id = f.organization_id AND a.patient_id = f.patient_id AND a.attention = 'scheduled' AND a.starts_at > now()
    ORDER BY a.starts_at LIMIT 1) candidate ON true
  LEFT JOIN LATERAL (SELECT a.contact_preference FROM appointments a
    WHERE a.organization_id = f.organization_id AND a.patient_id = f.patient_id AND a.contact_preference IS NOT NULL
    ORDER BY a.created_at DESC LIMIT 1) contact ON true
  WHERE f.organization_id = $1 AND (access.readable OR m.user_id = $3 OR NOT EXISTS (
    SELECT 1 FROM membership_roles mr
    WHERE mr.organization_id = m.organization_id AND mr.membership_id = m.id AND mr.role = 'DOCTOR'))`

const toView = (r: FollowUpRow): FollowUpView => ({
  id: r.id,
  organizationId: r.organization_id,
  patientId: r.patient_id,
  encounterId: r.encounter_id,
  kind: r.kind,
  reason: r.reason ?? undefined,
  reviewOn: r.review_on,
  responsibleUserId: r.responsible_user_id,
  status: r.status,
  appointmentId: r.appointment_id ?? undefined,
  version: r.version,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  resolvedAt: r.resolved_at?.toISOString(),
  resolvedBy: r.resolved_by ?? undefined,
  patient: { id: r.patient_id, firstName: r.first_name, lastName: r.last_name ?? undefined, phone: r.phone ?? undefined },
  responsibleName: r.responsible_name,
  appointmentStart: r.status === 'scheduled' && !r.interrupted ? r.linked_start?.toISOString() : undefined,
  interrupted: r.interrupted,
  candidate: r.candidate_id && r.candidate_start ? { id: r.candidate_id, start: r.candidate_start.toISOString() } : undefined,
  contactPreference: r.contact_preference ?? undefined,
})

export async function listFollowUps(
  { db, organization, roles, userId }: Access,
  filter: { id: string } | { patientId: string } | { pending: true },
): Promise<FollowUpView[]> {
  const [where, value] =
    'id' in filter ? ['f.id = $4', filter.id] : 'patientId' in filter ? ['f.patient_id = $4', filter.patientId] : ["f.status <> $4", 'resolved']
  const { rows } = await db.query<FollowUpRow>(`${VIEW} AND ${where} ORDER BY f.review_on, f.created_at, f.id`, [
    organization.id, canIn(organization, roles, 'clinical_records.read'), userId, value,
  ])
  return rows.map(toView)
}

/** Equipo activo, a quien se le puede encargar un seguimiento. */
export async function listAssignees({ db, organization }: Access): Promise<(Assignee & { membershipId: string })[]> {
  const { rows } = await db.query<{ id: string; user_id: string; full_name: string; roles: Access['roles'] }>(
    `SELECT m.id, m.user_id, u.full_name, ARRAY(SELECT role::text FROM membership_roles r
        WHERE r.organization_id = m.organization_id AND r.membership_id = m.id) AS roles
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = $1 AND m.status = 'active' AND u.status = 'active' ORDER BY u.full_name, u.id`,
    [organization.id],
  )
  return rows.map((r) => ({
    membershipId: r.id, userId: r.user_id, name: r.full_name, clinical: hasPermission(r.roles, 'clinical_records.read'),
  }))
}

/** Retiene el pendiente. Uno que quien pide no puede ver y uno inexistente responden igual. */
export async function lockFollowUp(access: Access, id: string): Promise<FollowUpView> {
  if (isUuid(id)) {
    await access.db.query('SELECT 1 FROM follow_ups WHERE organization_id = $1 AND id = $2 FOR UPDATE', [access.organization.id, id])
    const [view] = await listFollowUps(access, { id })
    if (view) return view
  }
  throw new HttpProblem('not_found', 'No encontramos ese pendiente')
}

export async function saveFollowUp(
  access: Access,
  id: string,
  next: { status: 'open'; reviewOn: string } | { status: 'scheduled'; appointmentId: string } | { status: 'resolved' },
) {
  await access.db.query(
    `UPDATE follow_ups SET status = $3, review_on = coalesce($4, review_on),
       appointment_id = CASE $3 WHEN 'scheduled' THEN $5::uuid WHEN 'open' THEN NULL ELSE appointment_id END,
       resolved_at = CASE $3 WHEN 'resolved' THEN now() END, resolved_by = CASE $3 WHEN 'resolved' THEN $6::uuid END
     WHERE organization_id = $1 AND id = $2`,
    [
      access.organization.id, id, next.status, 'reviewOn' in next ? next.reviewOn : null,
      'appointmentId' in next ? next.appointmentId : null, access.userId,
    ],
  )
  await audit(access, 'follow_ups.update', { type: 'follow_up', id }, next)
}

export interface NewFollowUp {
  patientId: string
  encounterId: string
  membershipId: string
  kind: FollowUpKind
  reason: string
  reviewOn: string
  appointmentId?: string
}

export async function insertFollowUp(access: Access, f: NewFollowUp): Promise<string> {
  const { db, organization } = access
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO follow_ups (organization_id, patient_id, encounter_id, responsible_membership_id, kind, review_on, status, appointment_id)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::uuid IS NULL THEN 'open' ELSE 'scheduled' END, $7) RETURNING id`,
    [organization.id, f.patientId, f.encounterId, f.membershipId, f.kind, f.reviewOn, f.appointmentId ?? null],
  )
  const id = rows[0]!.id
  await db.query('INSERT INTO clinical.follow_up_reasons (organization_id, follow_up_id, patient_id, reason) VALUES ($1, $2, $3, $4)', [
    organization.id, id, f.patientId, f.reason,
  ])
  await audit(access, 'follow_ups.create', { type: 'follow_up', id }, { kind: f.kind, reviewOn: f.reviewOn, membershipId: f.membershipId })
  return id
}

/** Turno futuro de la misma paciente que puede ocupar el lugar del pendiente. Queda retenido. */
export async function usableAppointment(access: Access, patientId: string, id: string): Promise<Appointment> {
  const now: Instant = new Date().toISOString()
  const appointment = await lockAppointment(access, id).catch((error: unknown) => {
    if (error instanceof HttpProblem) return undefined
    throw error
  })
  if (appointment?.patientId !== patientId || appointment.attention !== 'scheduled' || appointment.start <= now) {
    throw new HttpProblem('validation', 'Ese turno ya no está disponible. Elegí otro horario.')
  }
  return appointment
}
