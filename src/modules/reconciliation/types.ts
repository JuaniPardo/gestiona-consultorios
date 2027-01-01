import type { Instant } from '@/core/time'
import type { AppointmentView, CalendarEventView } from '@/modules/agenda/types'
import type { Patient } from '@/modules/patients/types'

export type PatientOption = Pick<Patient, 'id' | 'firstName' | 'lastName' | 'phone'>

/** Propuesta a validar. Nunca se aplica sola ni usa antecedentes clínicos. */
export interface Suggestion {
  /** Parte del texto que parece un nombre. Sirve para buscar o para crear la ficha. */
  patientQuery: string
  phone?: string
  /** Solo si hay una única coincidencia posible. */
  patient?: PatientOption
  candidateCount: number
  serviceId?: string
  /** Lo que el texto no alcanza a decir. */
  hint?: string
}

export interface ReconciliationAppointment extends AppointmentView {
  suggestion: Suggestion
  /** Era un evento suelto del calendario y se clasificó como turno. */
  convertedFromEventId?: string
}

export interface ReconciliationEvent extends CalendarEventView {
  classifiedAsBlock: boolean
  possibleBlock: boolean
}

export interface ReconciliationWeek {
  appointments: ReconciliationAppointment[]
  events: ReconciliationEvent[]
}

/** Otro turno de la misma paciente ese día: puede ser el mismo, anotado dos veces. */
export interface SameDayDetails {
  appointments: AppointmentView[]
}

/** Evento del Google simulado. */
export interface GoogleEvent {
  id: string
  organizationId: string
  /** Vínculo con el turno. Es único: un turno nunca tiene dos eventos. */
  appointmentId?: string
  summary: string
  description: string
  start: Instant
  end: Instant
  status: 'confirmed' | 'cancelled'
  /** Versiones del evento. La primera es la original. */
  history: GoogleEventVersion[]
}

export interface GoogleEventVersion {
  at: Instant
  summary: string
  by: 'google' | 'app'
}

export interface GoogleEventView {
  event: GoogleEvent | null
  /** Hay un cambio que todavía no llegó a Google. */
  pending: boolean
}
