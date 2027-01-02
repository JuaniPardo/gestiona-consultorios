import type { Instant, LocalDate } from '@/core/time'
import type { Patient } from '@/modules/patients/types'

/** Cuatro estados independientes (sección 06). Completar nunca equivale a confirmar. */
export type Completeness = 'basic' | 'identified' | 'complete'
export type ConfirmationStatus = 'not_requested' | 'pending' | 'confirmed' | 'declined'
export type AttentionStatus = 'scheduled' | 'waiting' | 'in_consultation' | 'attended' | 'no_show' | 'cancelled'
/** Seña de la reserva. Señar no confirma la asistencia, ni al revés. */
export type DepositStatus = 'pending' | 'received'
export type SyncStatus = 'synced' | 'pending' | 'error' | 'conflict'

export type ContactPreference = 'whatsapp' | 'call' | 'none'

export interface Appointment {
  id: string
  organizationId: string
  professionalId: string
  patientId?: string
  serviceId?: string
  start: Instant
  end: Instant
  /** Lo que se escribió al reservar. Se conserva tal cual para siempre. */
  originalText: string
  administrativeNote?: string
  contactPreference?: ContactPreference
  origin: 'app' | 'google'
  confirmation: ConfirmationStatus
  deposit: DepositStatus
  /** Importe de la seña en centavos. Solo si está señado, y puede faltar. */
  depositAmountCents?: number
  /** Cuándo se anotó la seña, no cuándo se pagó. */
  depositRecordedAt?: Instant
  attention: AttentionStatus
  /** Ausente si la organización no tiene Google conectado. */
  sync?: SyncStatus
  /** Aumenta en cada cambio. Se envía al editar para no pisar cambios ajenos. */
  version: number
  createdAt: Instant
  updatedAt: Instant
}

/** Turno con lo necesario para mostrarlo sin más consultas. */
export interface AppointmentView extends Appointment {
  completeness: Completeness
  patient?: Pick<Patient, 'id' | 'firstName' | 'lastName' | 'phone'>
  serviceName?: string
  /** Llegó de Google encima de otro turno: hay que mover o cancelar uno de los dos. */
  overlaps?: boolean
  /** Cambió de horario en los dos lados, o se borró en Google. Hay que elegir. */
  googleReview?: GoogleReview
}

export type GoogleReview = { kind: 'moved'; start: Instant; end: Instant } | { kind: 'deleted' }

/** Efecto sobre la disponibilidad. Independiente de si el evento se ve. */
export type AvailabilityEffect = 'block' | 'warn' | 'inform' | 'ignore'

export interface CalendarSource {
  id: string
  organizationId: string
  name: string
  kind: 'practice' | 'personal' | 'family' | 'training' | 'holidays'
  effect: AvailabilityEffect
  visible: boolean
  /** Si está, solo esta persona ve los títulos. El resto ve «Compromiso». */
  privateToUserId?: string
}

export interface CalendarEvent {
  id: string
  organizationId: string
  sourceId: string
  start: Instant
  end: Instant
  allDay: boolean
  title: string
}

export interface CalendarEventView extends CalendarEvent {
  sourceName: string
  sourceKind: CalendarSource['kind']
  effect: AvailabilityEffect
}

export interface AgendaCalendar {
  events: CalendarEventView[]
  /** Calendarios que no respondieron. La disponibilidad es incompleta. */
  unavailableSources: string[]
}

export type AvailabilityWarningKind = 'event' | 'outside_hours' | 'past' | 'same_patient'

export interface AvailabilityWarning {
  kind: AvailabilityWarningKind
  message: string
}

export interface Slot {
  start: Instant
  end: Instant
  warnings: AvailabilityWarning[]
}

export type DayPart = 'any' | 'morning' | 'afternoon'

export interface AvailabilityQuery {
  from: LocalDate
  days: number
  durationMin: number
  professionalId: string
  dayPart?: DayPart
  /** Al mover un turno, su propio horario no cuenta como ocupado. */
  excludeAppointmentId?: string
}

export interface AvailabilityResult {
  slots: Slot[]
  unavailableSources: string[]
}

export interface SlotTakenDetails {
  alternatives: Slot[]
}

export interface AvailabilityWarningDetails {
  warnings: AvailabilityWarning[]
}
