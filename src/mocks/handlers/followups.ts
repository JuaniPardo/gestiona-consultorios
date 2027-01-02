import { http } from 'msw'
import { hasPermission } from '@/core/auth/permissions'
import { nowInstant } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { followUpActionSchema } from '@/modules/followups/schemas'
import type { Assignee, FollowUp, FollowUpView } from '@/modules/followups/types'
import { db } from '../db'
import { canReadRecord } from './careRelationship'
import { authorize, exclusive, HttpProblem, parseBody, respond, respondWrite, type Access } from './http'

const GONE = new Set<Appointment['attention']>(['cancelled', 'no_show'])

/** El turno vinculado dejó de servir: se canceló, no vino o ahora es de otra paciente. */
const isInterrupted = (f: FollowUp, appointment: Appointment | undefined): boolean =>
  f.status === 'scheduled' && (!appointment || GONE.has(appointment.attention) || appointment.patientId !== f.patientId)

export async function assigneesOf(orgId: string): Promise<Assignee[]> {
  const memberships = await db.memberships.where('organizationId').equals(orgId).toArray()
  const users = await db.users.bulkGet(memberships.map((m) => m.userId))
  return memberships.map((m, i) => ({
    userId: m.userId,
    name: users[i]?.name ?? 'Sin dato',
    clinical: hasPermission(m.roles, 'clinical_records.read'),
  }))
}

/**
 * Cada persona ve lo suyo y lo delegado a quien no tiene rol médico. El motivo
 * sale solo si además puede leer esa historia.
 */
export async function followUpViews(access: Access, rows: FollowUp[]): Promise<FollowUpView[]> {
  const orgId = access.organization.id
  const now = nowInstant()
  const assignees = new Map((await assigneesOf(orgId)).map((a) => [a.userId, a]))
  const readable = new Map<string, boolean>()
  for (const id of new Set(rows.map((r) => r.patientId))) readable.set(id, await canReadRecord(access, id))

  const views: FollowUpView[] = []
  for (const row of rows) {
    const canRead = readable.get(row.patientId)!
    const delegated = assignees.get(row.responsibleUserId)?.clinical === false
    if (!canRead && !delegated && row.responsibleUserId !== access.user.id) continue
    const patient = await db.patients.get(row.patientId)
    if (!patient) continue
    const appointments = await db.appointments.where('[organizationId+patientId]').equals([orgId, row.patientId]).toArray()
    const linked = row.appointmentId ? await db.appointments.get(row.appointmentId) : undefined
    const interrupted = isInterrupted(row, linked)
    const candidate = appointments
      .filter((a) => a.attention === 'scheduled' && a.start > now)
      .sort((a, b) => a.start.localeCompare(b.start))[0]
    const contactPreference = appointments
      .filter((a) => a.contactPreference)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.contactPreference
    const { reason, ...rest } = row
    views.push({
      ...rest,
      reason: canRead ? reason : undefined,
      patient: { id: patient.id, firstName: patient.firstName, lastName: patient.lastName, phone: patient.phone },
      responsibleName: assignees.get(row.responsibleUserId)?.name ?? 'Sin dato',
      appointmentStart: row.status === 'scheduled' && !interrupted ? linked?.start : undefined,
      interrupted,
      candidate: candidate && { id: candidate.id, start: candidate.start },
      contactPreference,
    })
  }
  return views.sort((a, b) => a.reviewOn.localeCompare(b.reviewOn))
}

/** Solo si quien pide puede ver el pendiente. Uno ajeno y uno inexistente responden igual. */
async function findFollowUp(access: Access, id: string): Promise<{ row: FollowUp; view: FollowUpView }> {
  const row = await db.followUps.get(id)
  const [view] = row && row.organizationId === access.organization.id ? await followUpViews(access, [row]) : []
  if (!row || !view) throw new HttpProblem('not_found', 'No encontramos ese pendiente')
  return { row, view }
}

/** Pendiente que se quiere resolver con un turno nuevo. */
export async function followUpToSchedule(access: Access, id: string, patientId: string | undefined) {
  const { row, view } = await findFollowUp(access, id)
  if (row.patientId !== patientId) throw new HttpProblem('validation', 'Ese seguimiento es de otra paciente')
  return { row, pending: row.status === 'open' || view.interrupted }
}

export const changed = (row: FollowUp, changes: Partial<FollowUp>): FollowUp => ({
  ...row, ...changes, version: row.version + 1, updatedAt: nowInstant(),
})

export async function linkFollowUp(row: FollowUp, appointment: Appointment): Promise<FollowUp> {
  const next = changed(row, { status: 'scheduled', appointmentId: appointment.id })
  await db.followUps.put(next)
  return next
}

/** Turno futuro de la misma paciente que puede ocupar el lugar del pendiente. */
export async function usableAppointment(orgId: string, patientId: string, id: string): Promise<Appointment> {
  const appointment = await db.appointments.get(id)
  const usable =
    appointment?.organizationId === orgId && appointment.patientId === patientId &&
    appointment.attention === 'scheduled' && appointment.start > nowInstant()
  if (!usable) throw new HttpProblem('validation', 'Ese turno ya no está disponible. Elegí otro horario.')
  return appointment
}

export const followUpHandlers = [
  http.get('*/api/v1/organizations/:orgId/follow-ups', ({ request, params }) =>
    respond(async () => {
      const access = await authorize(request, params.orgId, 'follow_ups.coordinate')
      const rows = await db.followUps.where('organizationId').equals(access.organization.id).toArray()
      return followUpViews(access, rows.filter((f) => f.status !== 'resolved'))
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/follow-up-assignees', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'follow_ups.coordinate')
      return assigneesOf(organization.id)
    }),
  ),

  http.patch('*/api/v1/organizations/:orgId/follow-ups/:id', ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorize(request, params.orgId, 'follow_ups.coordinate')
      const input = await parseBody(request, followUpActionSchema)
      return exclusive(async () => {
        const { row } = await findFollowUp(access, String(params.id))
        // Reintento de un cambio que ya se aplicó: devolver lo guardado.
        const applied =
          input.action === 'resolve' ? row.status === 'resolved'
          : input.action === 'link' ? row.status === 'scheduled' && row.appointmentId === input.appointmentId
          : row.status === 'open' && row.reviewOn === input.reviewOn
        if (!applied) {
          if (row.version !== input.version) {
            throw new HttpProblem('version_mismatch', 'Este pendiente cambió mientras lo mirabas. Ya está actualizado.')
          }
          if (input.action === 'resolve') {
            await db.followUps.put(changed(row, { status: 'resolved', resolvedAt: nowInstant(), resolvedBy: access.user.id }))
          } else if (input.action === 'link') {
            await linkFollowUp(row, await usableAppointment(row.organizationId, row.patientId, input.appointmentId))
          } else {
            await db.followUps.put(changed(row, {
              status: 'open', reviewOn: input.reviewOn, appointmentId: undefined, resolvedAt: undefined, resolvedBy: undefined,
            }))
          }
        }
        return (await followUpViews(access, [(await db.followUps.get(row.id))!]))[0]
      })
    }),
  ),
]
