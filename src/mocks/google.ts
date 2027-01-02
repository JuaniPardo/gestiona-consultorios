import type { Organization } from '@/core/organization/types'
import { localDateOf } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import type { Patient } from '@/modules/patients/types'
import type { GoogleEvent } from '@/modules/reconciliation/types'
import { projectToGoogle, sameContent } from '@/modules/reconciliation/domain/googleProjection'

/** Identificador estable: repetir el envío apunta siempre al mismo evento. */
export const googleIdFor = (localId: string): string => `g${localId.toLowerCase().replace(/[^a-z0-9]/g, '')}`

const linkTo = (appointment: Appointment, organization: Organization): string =>
  `/o/${organization.slug}/agenda/semana?fecha=${localDateOf(appointment.start, organization.timezone)}&turno=${appointment.id}`

/**
 * Evento tal como debe quedar, o el mismo objeto si ya estaba al día: así un
 * reintento no suma una versión.
 */
export function applyToGoogle(
  appointment: Appointment,
  patient: Patient | undefined,
  organization: Organization,
  existing: GoogleEvent | undefined,
  at: string,
): GoogleEvent {
  const content = projectToGoogle({
    appointment, patient, currentDescription: existing?.description ?? '', link: linkTo(appointment, organization),
  })
  if (existing && sameContent(existing, content)) return existing
  return {
    id: existing?.id ?? googleIdFor(appointment.id),
    organizationId: organization.id,
    appointmentId: appointment.id,
    ...content,
    history: [...(existing?.history ?? []), { at, summary: content.summary, by: 'app' }],
  }
}
