import type { WorkingHours } from '@/core/organization/types'
import {
  addMinutes,
  daysFrom,
  localDateOf,
  localTimeOf,
  overlaps,
  toInstant,
  weekdayOf,
  type Instant,
  type LocalDate,
} from '@/core/time'
import type { Appointment, AvailabilityWarning, CalendarEventView, DayPart, Slot } from '../types'

export const SLOT_STEP_MIN = 30
const MIDDAY = '13:00'

interface Interval {
  start: Instant
  end: Instant
}

export interface AvailabilityContext {
  timezone: string
  workingHours: readonly WorkingHours[]
  /** Turnos del mismo profesional. */
  appointments: readonly Pick<Appointment, 'id' | 'start' | 'end' | 'attention'>[]
  events: readonly CalendarEventView[]
  now: Instant
  excludeAppointmentId?: string
}

export interface IntervalCheck {
  blocked: boolean
  warnings: AvailabilityWarning[]
}

const isInsideHours = (interval: Interval, ctx: AvailabilityContext): boolean => {
  const date = localDateOf(interval.start, ctx.timezone)
  return ctx.workingHours.some(
    (h) =>
      h.weekday === weekdayOf(date) &&
      Date.parse(toInstant(date, h.from, ctx.timezone)) <= Date.parse(interval.start) &&
      Date.parse(toInstant(date, h.to, ctx.timezone)) >= Date.parse(interval.end),
  )
}

/** Comprueba un intervalo completo. Se usa al ofrecer horarios y otra vez al guardar. */
export function checkInterval(interval: Interval, ctx: AvailabilityContext): IntervalCheck {
  const warnings: AvailabilityWarning[] = []
  const blocked =
    ctx.appointments.some(
      (a) => a.id !== ctx.excludeAppointmentId && a.attention !== 'cancelled' && overlaps(a, interval),
    ) || ctx.events.some((e) => e.effect === 'block' && overlaps(e, interval))

  for (const event of ctx.events) {
    if (event.effect !== 'warn' || !overlaps(event, interval)) continue
    const when = event.allDay
      ? 'todo el día'
      : `de ${localTimeOf(event.start, ctx.timezone)} a ${localTimeOf(event.end, ctx.timezone)}`
    warnings.push({ kind: 'event', message: `${event.title}, ${when}` })
  }
  if (!isInsideHours(interval, ctx)) {
    warnings.push({ kind: 'outside_hours', message: 'Queda fuera del horario de atención' })
  }
  if (Date.parse(interval.start) < Date.parse(ctx.now)) {
    warnings.push({ kind: 'past', message: 'Ese horario ya pasó' })
  }
  return { blocked, warnings }
}

export interface SlotRequest {
  from: LocalDate
  days: number
  durationMin: number
  dayPart?: DayPart
}

/**
 * Horarios libres dentro de la jornada. Incluye los que se superponen con un
 * compromiso que solo advierte, marcados con su advertencia.
 */
export function findSlots(request: SlotRequest, ctx: AvailabilityContext): Slot[] {
  const slots: Slot[] = []
  for (const date of daysFrom(request.from, request.days)) {
    const hours = ctx.workingHours
      .filter((h) => h.weekday === weekdayOf(date))
      .sort((a, b) => a.from.localeCompare(b.from))
    for (const block of hours) {
      const end = toInstant(date, block.to, ctx.timezone)
      for (
        let start = toInstant(date, block.from, ctx.timezone);
        Date.parse(addMinutes(start, request.durationMin)) <= Date.parse(end);
        start = addMinutes(start, SLOT_STEP_MIN)
      ) {
        const time = localTimeOf(start, ctx.timezone)
        if (request.dayPart === 'morning' && time >= MIDDAY) continue
        if (request.dayPart === 'afternoon' && time < MIDDAY) continue
        const interval = { start, end: addMinutes(start, request.durationMin) }
        const check = checkInterval(interval, ctx)
        if (check.blocked || check.warnings.some((w) => w.kind === 'past')) continue
        slots.push({ ...interval, warnings: check.warnings })
      }
    }
  }
  return slots
}

/** Horarios libres más cercanos al que se ocupó, primero los del mismo día. */
export function nearestSlots(slots: readonly Slot[], target: Instant, timezone: string, limit = 4): Slot[] {
  const day = localDateOf(target, timezone)
  const distance = (s: Slot) => Math.abs(Date.parse(s.start) - Date.parse(target))
  const other = (s: Slot) => (localDateOf(s.start, timezone) === day ? 0 : 1)
  return [...slots]
    .sort((a, b) => other(a) - other(b) || distance(a) - distance(b))
    .slice(0, limit)
    .sort((a, b) => a.start.localeCompare(b.start))
}
