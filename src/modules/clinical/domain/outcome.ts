import { localTimeOf } from '@/core/time'
import { KIND_LABELS } from '@/modules/followups/domain/followups'
import type { FollowUpView } from '@/modules/followups/types'
import type { EncounterOutcome } from '../types'
import { formatHistoryDate, formatHistoryInstant } from './labels'

/** Qué se decidió al cerrar y en qué quedó, en una oración. */
export function describeOutcome(outcome: EncounterOutcome | undefined, followUps: readonly FollowUpView[], tz: string): string | null {
  if (!outcome) return null
  if (outcome.type === 'on_demand') return `A demanda${outcome.note ? `. ${outcome.note}` : ''}`
  const followUp = followUps.find((f) => f.id === outcome.followUpId)
  if (!followUp) return null
  const what = `${KIND_LABELS[followUp.kind]}${followUp.reason && followUp.reason !== KIND_LABELS[followUp.kind] ? `: ${followUp.reason}` : ''}`
  if (followUp.status === 'resolved') return `${what}. Resuelto`
  if (followUp.interrupted) return `${what}. Se cayó el turno y falta retomarlo`
  if (followUp.appointmentStart) {
    return `${what}. Turno el ${formatHistoryInstant(followUp.appointmentStart, tz).toLowerCase()}, ${localTimeOf(followUp.appointmentStart, tz)}`
  }
  return `${what}. Para el ${formatHistoryDate(followUp.reviewOn, tz).toLowerCase()}, sin turno todavía`
}
