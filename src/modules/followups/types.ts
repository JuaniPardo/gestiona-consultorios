import type { Instant, LocalDate } from '@/core/time'
import type { ContactPreference } from '@/modules/agenda/types'
import type { Patient } from '@/modules/patients/types'

/** `next_visit` nace al agendar desde la consulta: si el turno se cae, lo acordado no se pierde. */
export type FollowUpKind = 'control' | 'session' | 'reassessment' | 'next_visit'
export type FollowUpStatus = 'open' | 'scheduled' | 'resolved'

/** HC-04. Algo por retomar. No ocupa horario en la agenda. */
export interface FollowUp {
  id: string
  organizationId: string
  patientId: string
  /** Visita en la que se acordó. */
  encounterId: string
  kind: FollowUpKind
  /** Motivo clínico: solo lo ve quien puede leer la historia. */
  reason: string
  reviewOn: LocalDate
  responsibleUserId: string
  status: FollowUpStatus
  appointmentId?: string
  version: number
  createdAt: Instant
  updatedAt: Instant
  resolvedAt?: Instant
  resolvedBy?: string
}

export interface FollowUpView extends Omit<FollowUp, 'reason'> {
  /** Ausente si quien mira no puede leer la historia. */
  reason?: string
  patient: Pick<Patient, 'id' | 'firstName' | 'lastName' | 'phone'>
  responsibleName: string
  /** Turno vinculado, si sigue vigente. */
  appointmentStart?: Instant
  /** Se agendó, pero el turno se canceló, no vino o pasó a otra paciente. */
  interrupted: boolean
  /** Otro turno futuro de la paciente, que puede ser este mismo control. */
  candidate?: { id: string; start: Instant }
  /** Lo último que indicó la paciente al reservar. */
  contactPreference?: ContactPreference
}

export interface Assignee {
  userId: string
  name: string
  /** Sin rol médico ve la tarea, pero no el motivo. */
  clinical: boolean
}
