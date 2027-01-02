import { addDays, type LocalDate } from '@/core/time'
import type { FollowUpKind, FollowUpView } from '../types'

/** Dicho sin contenido clínico: lo lee también recepción. */
export const KIND_LABELS: Record<FollowUpKind, string> = {
  control: 'Control',
  session: 'Próxima sesión',
  reassessment: 'Reevaluación',
  next_visit: 'Próxima visita',
}

export const isPending = (f: Pick<FollowUpView, 'status' | 'interrupted'>): boolean =>
  f.status === 'open' || f.interrupted

export type Urgency = 'interrupted' | 'overdue' | 'week' | 'later'

export const URGENCY_LABELS: Record<Urgency, string> = {
  interrupted: 'Se cayó el turno',
  overdue: 'Ya venció la fecha',
  week: 'Hasta dentro de una semana',
  later: 'Más adelante',
}

export function urgencyOf(f: Pick<FollowUpView, 'interrupted' | 'reviewOn'>, today: LocalDate): Urgency {
  if (f.interrupted) return 'interrupted'
  if (f.reviewOn < today) return 'overdue'
  return f.reviewOn <= addDays(today, 7) ? 'week' : 'later'
}

/** Mensaje editable. Nunca nombra el motivo, el procedimiento ni el tipo de control. */
export const contactMessage = (firstName: string, organizationName: string): string =>
  `Hola, ${firstName}. Te escribo de ${organizationName} para coordinar tu próxima visita. ¿Qué día te queda bien?`
