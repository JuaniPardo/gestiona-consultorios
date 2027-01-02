import { formatLongDate, localDateOf, localTimeOf } from '@/core/time'
import type { Slot } from '../types'

const joinOptions = (items: string[]): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} o ${items.at(-1)}`

/** Texto para enviar horarios. Nunca menciona pacientes, tratamientos ni compromisos. */
export function slotsToText(slots: readonly Slot[], timezone: string): string {
  const byDate = new Map<string, string[]>()
  for (const slot of [...slots].sort((a, b) => a.start.localeCompare(b.start))) {
    const date = localDateOf(slot.start, timezone)
    byDate.set(date, [...(byDate.get(date) ?? []), localTimeOf(slot.start, timezone)])
  }
  const lines = [...byDate].map(([date, times]) => `• ${formatLongDate(date)}: ${joinOptions(times)}`)
  return ['Hola, tengo estos horarios disponibles:', ...lines, '¿Cuál te queda mejor?'].join('\n')
}
