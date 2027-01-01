import type { ReconciliationAppointment, ReconciliationEvent, ReconciliationWeek } from '../types'

export const isPendingAppointment = (a: ReconciliationAppointment): boolean => a.completeness !== 'complete'
export const isPendingEvent = (e: ReconciliationEvent): boolean => !e.classifiedAsBlock

export const pendingCount = (week: ReconciliationWeek): number =>
  week.appointments.filter(isPendingAppointment).length + week.events.filter(isPendingEvent).length
