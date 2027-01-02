import { HttpProblem } from '@/core/http/problem'
import { localDateOf, type Instant } from '@/core/time'
import type { Appointment } from '../types'

/** Reglas al cambiar un turno. Las aplican por igual la API real y la simulada. */
export type AppointmentInputChanges = { [K in keyof Appointment]?: Appointment[K] | null }

export interface AppointmentChange {
  /** Turno resultante, sin versión ni fecha de cambio: eso lo pone quien guarda. */
  next: Appointment
  /** Campos pedidos que son distintos de lo guardado. */
  fields: (keyof Appointment)[]
  /** Hay que volver a comprobar que el horario esté libre. */
  needsFreeSlot: boolean
  /** Hay que avisar si la paciente ya tiene otro turno ese día. */
  needsSameDayCheck: boolean
}

/** Lo pedido, sin los campos ausentes. `null` borra el dato. */
const requested = (input: AppointmentInputChanges) =>
  Object.fromEntries(
    Object.entries(input)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, value ?? undefined]),
  ) as Partial<Appointment>

/** Cambiar de quién es un turno: nunca si ya se atendió, ni dejándolo sin ningún dato. */
export function assertPatientChange(current: Appointment, patientId: string | undefined) {
  if (current.patientId && (current.attention === 'in_consultation' || current.attention === 'attended')) {
    throw new HttpProblem('validation', 'Ya se registró la atención: no se puede cambiar la paciente')
  }
  if (!patientId && !current.originalText) {
    throw new HttpProblem('validation', 'Este turno no tiene nada anotado: sin paciente no se sabría de quién es. Elegí otra paciente.')
  }
}

/** Campos pedidos que difieren de lo guardado. Vacío: es el reintento de algo ya aplicado. */
export function changedFields(current: Appointment, input: AppointmentInputChanges): (keyof Appointment)[] {
  const changes = requested(input)
  return (Object.keys(changes) as (keyof Appointment)[]).filter((k) => current[k] !== changes[k])
}

export function applyChanges(
  current: Appointment,
  input: AppointmentInputChanges,
  timezone: string,
  now: Instant,
): AppointmentChange {
  const changes = requested(input)
  const fields = changedFields(current, input)
  const next: Appointment = { ...current, ...changes }
  const moved = fields.some((k) => k === 'start' || k === 'end' || k === 'professionalId')
  const reactivated = current.attention === 'cancelled' && next.attention !== 'cancelled'
  const changesPatient = fields.includes('patientId')
  const changesDay = localDateOf(next.start, timezone) !== localDateOf(current.start, timezone)
  if (changesPatient) assertPatientChange(current, next.patientId)

  // Lo que confirmó una persona no vale para otra.
  if (changesPatient && current.patientId && !changes.confirmation) next.confirmation = 'not_requested'
  // Quien confirmó lo hizo para el horario anterior: hay que volver a preguntar.
  if (fields.includes('start') && next.confirmation === 'confirmed' && !changes.confirmation) {
    next.confirmation = 'pending'
  }
  if (next.deposit !== 'received' && changes.depositAmountCents) {
    throw new HttpProblem('validation', 'Solo un turno señado lleva monto')
  }
  if (next.deposit === 'pending') next.depositAmountCents = undefined
  if (fields.includes('deposit')) next.depositRecordedAt = next.deposit === 'received' ? now : undefined

  const active = next.attention !== 'cancelled'
  return {
    next,
    fields,
    needsFreeSlot: active && (moved || reactivated),
    needsSameDayCheck: active && (changesPatient || changesDay || reactivated),
  }
}
