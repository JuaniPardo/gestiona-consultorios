import { IS_DEMO } from '@/core/mode'
import { formatMoney } from '@/core/money'
import type { Organization } from '@/core/organization/types'
import { patientName } from '@/modules/patients/types'
import type { AppointmentView, AttentionStatus, ConfirmationStatus, ContactPreference, SyncStatus } from '../types'

export const appointmentTitle = (a: AppointmentView): string =>
  a.patient ? patientName(a.patient) : a.originalText || 'Sin nombre'

/** Qué dato falta, dicho como tarea. */
export const missingLabel = (a: AppointmentView): string | null =>
  a.completeness === 'basic' ? 'Falta elegir la paciente' : a.completeness === 'identified' ? 'Falta el servicio' : null

export const CONFIRMATION_LABELS: Record<ConfirmationStatus, string> = {
  not_requested: 'Sin pedir confirmación',
  pending: 'Espera confirmación',
  confirmed: 'Confirmado',
  declined: 'Avisó que no viene',
}

export const ATTENTION_LABELS: Record<AttentionStatus, string> = {
  scheduled: 'Agendado',
  waiting: 'En espera',
  in_consultation: 'En consulta',
  attended: 'Atendido',
  no_show: 'No vino',
  cancelled: 'Cancelado',
}

const GOOGLE = IS_DEMO ? 'Google (simulado)' : 'Google Calendar'
export const SYNC_LABELS: Record<SyncStatus, string> = {
  synced: `Al día con ${GOOGLE}`,
  pending: `Guardado. Pendiente de sincronizar con ${GOOGLE}`,
  error: `Guardado. No se pudo sincronizar con ${GOOGLE}. Se reintenta solo`,
  conflict: `Hay cambios distintos en ${GOOGLE}`,
}

export const CONTACT_LABELS: Record<ContactPreference, string> = {
  whatsapp: 'WhatsApp',
  call: 'Llamada',
  none: 'Prefiere que no la contacten',
}

/** La seña va aparte del estado: «Confirmado» y «Sin seña» pueden ser ciertos a la vez. */
export function depositTag(
  a: AppointmentView,
  organization: Pick<Organization, 'currency' | 'locale'>,
): { text: string; tone: 'success' | 'neutral' } | null {
  if (a.deposit === 'received') {
    const amount = a.depositAmountCents && formatMoney(a.depositAmountCents, organization)
    return { text: amount ? `Señado ${amount}` : 'Señado', tone: 'success' }
  }
  return a.attention === 'scheduled' ? { text: 'Sin seña', tone: 'neutral' } : null
}

/** El único estado que ayuda a decidir ahora, o ninguno. */
export function statusOf(a: AppointmentView): { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } | null {
  if (a.attention === 'cancelled') return { text: 'Cancelado', tone: 'neutral' }
  if (a.attention === 'no_show') return { text: 'No vino', tone: 'danger' }
  if (a.attention !== 'scheduled') return { text: ATTENTION_LABELS[a.attention], tone: 'neutral' }
  if (a.sync === 'conflict' || a.sync === 'error') return { text: 'Revisar Google', tone: 'danger' }
  if (a.overlaps) return { text: 'Encimado', tone: 'danger' }
  if (a.confirmation === 'confirmed') return { text: 'Confirmado', tone: 'success' }
  if (a.confirmation === 'declined') return { text: 'No viene', tone: 'danger' }
  if (a.confirmation === 'pending') return { text: 'Espera confirmación', tone: 'warning' }
  return null
}
