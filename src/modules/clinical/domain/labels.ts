import { capitalize } from '@/core/text'
import { formatLongDate, localDateOf, today, type Instant, type LocalDate } from '@/core/time'
import type { PlanStepStatus, ProductUse } from '../types'
import type { PlanDifference } from './plan'

/** «Viernes 9 de octubre», con el año si no es el actual. */
export function formatHistoryDate(date: LocalDate, tz: string): string {
  const year = date.slice(0, 4)
  return year === today(tz).slice(0, 4) ? formatLongDate(date) : `${formatLongDate(date)} de ${year}`
}

export const formatHistoryInstant = (instant: Instant, tz: string): string =>
  formatHistoryDate(localDateOf(instant, tz), tz)

const plural = (n: number, one: string, many: string) => `hace ${n} ${n === 1 ? one : many}`

/** «hace 5 semanas». Para orientarse; la fecha exacta va siempre al lado. */
export function formatElapsed(instant: Instant, tz: string): string {
  const days = Math.round((Date.parse(today(tz)) - Date.parse(localDateOf(instant, tz))) / 86_400_000)
  if (days <= 0) return 'hoy'
  if (days === 1) return 'ayer'
  if (days < 14) return plural(days, 'día', 'días')
  if (days < 60) return plural(Math.round(days / 7), 'semana', 'semanas')
  if (days < 365) return plural(Math.round(days / 30.4), 'mes', 'meses')
  return plural(Math.floor(days / 365), 'año', 'años')
}

export const formatProduct = ({ name, amount, unit, lot }: ProductUse): string =>
  `${name}, ${amount.toLocaleString('es')} ${unit}${lot ? `, lote ${lot}` : ''}`

/** Los tres estados se dicen con palabras, nunca solo con color. */
export const STATUS_LABELS: Record<PlanStepStatus, string> = {
  done: 'Realizado',
  agreed: 'Acordado, falta hacer',
  discussed: 'Conversado, sin decidir',
}

const BECAME: Record<PlanStepStatus, string> = { done: 'Se realizó', agreed: 'Se acordó', discussed: 'Se conversó' }

export function describeDifference(difference: PlanDifference): string {
  switch (difference.kind) {
    case 'added':
      return `${BECAME[difference.status]}: ${difference.title}`
    case 'status':
      // Volver atrás es una corrección y se cuenta como tal.
      if (difference.from === 'done' || difference.status === 'discussed') {
        return `Volvió a «${capitalize(STATUS_LABELS[difference.status])}»: ${difference.title}`
      }
      return `${BECAME[difference.status]}: ${difference.title}`
    case 'edited':
      return `Se modificó: ${difference.title}`
    case 'removed':
      return `Se quitó del plan: ${difference.title}`
    case 'reordered':
      return 'Se cambió el orden'
  }
}
