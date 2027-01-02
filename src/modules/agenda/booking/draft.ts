import { newId } from '@/core/ids'
import type { LocalDate, LocalTime } from '@/core/time'
import type { PatientRef } from '@/modules/patients/components/PatientSelector'
import type { PatientInput } from '@/modules/patients/schemas'
import { patientName } from '@/modules/patients/types'
import type { ContactPreference } from '../types'

/** Todo lo necesario para retomar una reserva después de ir a WhatsApp. */
export interface BookingDraft {
  /** Se genera una vez por reserva: reintentar nunca duplica. */
  idempotencyKey: string
  date: LocalDate
  time: LocalTime | null
  durationMin: number
  professionalId?: string
  text: string
  patient: PatientRef | null
  serviceId: string | null
  /** Pendiente que se resuelve con este turno. Solo vale para esa paciente. */
  followUpId?: string
  note: string
  contactPreference: ContactPreference | null
  /** Ausente en borradores guardados antes de que existiera la seña. */
  deposited?: boolean
  /** Monto tal como se escribió. */
  depositAmount?: string
  /** Alta de paciente a medio escribir, si estaba abierta. */
  newPatient: Partial<PatientInput> | null
  /** No hubo respuesta al guardar: no sabemos si quedó. Solo cabe reintentar igual. */
  uncertain: boolean
}

export type BookingPrefill = Partial<
  Pick<BookingDraft, 'date' | 'time' | 'durationMin' | 'professionalId' | 'patient' | 'serviceId' | 'followUpId'>
>

export const createDraft = (date: LocalDate, prefill: BookingPrefill = {}): BookingDraft => ({
  idempotencyKey: newId(),
  date,
  time: null,
  durationMin: 30,
  text: '',
  patient: null,
  serviceId: null,
  note: '',
  contactPreference: null,
  newPatient: null,
  uncertain: false,
  ...prefill,
})

/** Elegir un horario no alcanza para interrumpir después con un borrador. */
export const hasContent = (draft: BookingDraft): boolean =>
  Boolean(draft.text.trim() || draft.patient || draft.note.trim() || draft.newPatient || draft.deposited || draft.uncertain)

export const draftName = (draft: BookingDraft): string =>
  draft.patient ? patientName(draft.patient) : draft.text.trim() || draft.newPatient?.firstName?.trim() || 'Sin nombre'
