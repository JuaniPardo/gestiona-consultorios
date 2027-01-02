import type { Organization } from '@/core/organization/types'
import type { CalendarEvent } from '@/modules/agenda/types'
import type { GoogleEvent } from '@/modules/reconciliation/types'
import { applyToGoogle, googleIdFor } from '../google'
import type { SeedData } from './build'

export const googleEventFrom = (event: CalendarEvent, at: string): GoogleEvent => ({
  id: googleIdFor(event.id),
  organizationId: event.organizationId,
  summary: event.title,
  description: '',
  start: event.start,
  end: event.end,
  status: 'confirmed',
  history: [{ at, summary: event.title, by: 'google' }],
})

/** El calendario de Google del consultorio, coherente con los turnos sembrados. */
export function buildGoogleEvents(data: SeedData, organization: Organization): GoogleEvent[] {
  const patients = new Map(data.patients.map((p) => [p.id, p]))
  const fromAppointments = data.appointments.map((a) => {
    const original: GoogleEvent = {
      id: googleIdFor(a.id),
      organizationId: a.organizationId,
      appointmentId: a.id,
      summary: a.originalText,
      // Una anotación propia, para comprobar que se respeta.
      description: a.originalText === 'Carla labios' && !a.patientId ? 'Avisarle si se libera un turno antes' : '',
      start: a.start,
      end: a.end,
      status: 'confirmed',
      history: [{ at: a.createdAt, summary: a.originalText, by: 'google' }],
    }
    return applyToGoogle(a, a.patientId ? patients.get(a.patientId) : undefined, organization, original, a.updatedAt)
  })
  const loose = data.calendarEvents
    .filter((e) => e.sourceId === 'cal_practice')
    .map((e) => googleEventFrom(e, data.patients[0]!.createdAt))
  return [...fromAppointments, ...loose]
}
