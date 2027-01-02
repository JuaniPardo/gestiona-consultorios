import { completenessOf } from '@/modules/agenda/domain/completeness'
import type { Appointment, ConfirmationStatus } from '@/modules/agenda/types'
import type { Patient } from '@/modules/patients/types'
import type { GoogleEvent } from '../types'

/**
 * SUPUESTO POR CONFIRMAR: el texto original se conserva en la app y Google muestra
 * la versión reducida. Para cambiarlo alcanza con esta línea:
 * - `reduced`: «María F. · Pendiente»
 * - `private`: «Turno reservado», sin nombre
 * - `original`: deja el título tal como se escribió y solo agrega el enlace
 */
export type GoogleProfile = 'reduced' | 'private' | 'original'
export const GOOGLE_PROFILE: GoogleProfile = 'reduced'

const CONFIRMATION_LABEL: Record<ConfirmationStatus, string> = {
  not_requested: 'Pendiente',
  pending: 'Pendiente',
  confirmed: 'Confirmada',
  declined: 'No asiste',
}

/** Separa lo que escribe la app de las anotaciones de la persona en el mismo evento. */
const MANAGED_MARK = '— Datos de la app, no editar —'

export function ownNotes(description: string): string {
  const at = description.indexOf(MANAGED_MARK)
  return (at < 0 ? description : description.slice(0, at)).trim()
}

export type GoogleContent = Pick<GoogleEvent, 'summary' | 'description' | 'start' | 'end' | 'status'>

export interface ProjectionInput {
  appointment: Pick<
    Appointment,
    'start' | 'end' | 'attention' | 'confirmation' | 'originalText' | 'origin' | 'professionalId' | 'patientId' | 'serviceId'
  >
  patient?: Pick<Patient, 'firstName' | 'lastName'>
  /** Descripción actual del evento; sus anotaciones se respetan. */
  currentDescription: string
  /** Vuelve a pedir sesión y permisos al abrirse. */
  link: string
  profile?: GoogleProfile
}

/**
 * Contenido que debe tener el evento. Depende solo del turno, así que aplicarlo
 * dos veces no cambia nada. Nunca incluye servicio, teléfono ni datos clínicos.
 */
export function projectToGoogle(input: ProjectionInput): GoogleContent {
  const { appointment, patient, currentDescription, link, profile = GOOGLE_PROFILE } = input
  const notes = ownNotes(currentDescription)
  const base = {
    start: appointment.start,
    end: appointment.end,
    status: appointment.attention === 'cancelled' ? 'cancelled' : 'confirmed',
  } as const
  const original = appointment.originalText || 'Turno'
  const fromApp = appointment.origin === 'app'
  // Lo escrito en Google se conserva hasta completar el turno (sección 05, nivel 3). Lo anotado en la app
  // puede nombrar el tratamiento, así que nunca se copia.
  if (!fromApp && (!patient || completenessOf(appointment) !== 'complete')) return { ...base, summary: original, description: notes }

  const initial = patient?.lastName ? ` ${patient.lastName.charAt(0)}.` : ''
  const summary = {
    reduced: patient ? `${patient.firstName}${initial} · ${CONFIRMATION_LABEL[appointment.confirmation]}` : 'Turno reservado',
    private: 'Turno reservado',
    original,
  }[profile]
  return { ...base, summary, description: [notes, `${MANAGED_MARK}\n${link}`].filter(Boolean).join('\n\n') }
}

export const sameContent = (a: GoogleContent, b: GoogleContent): boolean =>
  a.summary === b.summary &&
  a.description === b.description &&
  a.start === b.start &&
  a.end === b.end &&
  a.status === b.status
