import type { WorkingHours } from '@/core/organization/types'
import { minutesBetween, toInstant, weekdayOf, type Instant, type LocalDate } from '@/core/time'
import type { AppointmentView, CalendarEventView } from '../types'

export type TimelineItem =
  | { type: 'appointment'; start: Instant; end: Instant; appointment: AppointmentView }
  | { type: 'event'; start: Instant; end: Instant; event: CalendarEventView }
  | { type: 'free'; start: Instant; end: Instant }

const MIN_FREE_MINUTES = 30

/** Jornada en orden: turnos, compromisos y los huecos que quedan por delante. */
export function buildTimeline(input: {
  date: LocalDate
  timezone: string
  workingHours: readonly WorkingHours[]
  appointments: readonly AppointmentView[]
  events: readonly CalendarEventView[]
  now: Instant
}): TimelineItem[] {
  const { date, timezone, now } = input
  const timed = input.events.filter((e) => !e.allDay)
  const busy = [
    ...input.appointments.filter((a) => a.attention !== 'cancelled'),
    ...input.events.filter((e) => e.effect === 'block'),
  ].sort((a, b) => a.start.localeCompare(b.start))

  const free: TimelineItem[] = []
  const pushFree = (start: Instant, end: Instant) => {
    if (minutesBetween(start, end) >= MIN_FREE_MINUTES) free.push({ type: 'free', start, end })
  }
  for (const hours of input.workingHours.filter((h) => h.weekday === weekdayOf(date))) {
    const end = toInstant(date, hours.to, timezone)
    let cursor = toInstant(date, hours.from, timezone)
    if (cursor < now) cursor = nextHalfHour(now)
    for (const interval of busy) {
      if (interval.end <= cursor || interval.start >= end) continue
      pushFree(cursor, interval.start)
      if (interval.end > cursor) cursor = interval.end
    }
    pushFree(cursor, end)
  }

  const order = { event: 0, appointment: 1, free: 2 }
  return [
    ...input.appointments.map((a): TimelineItem => ({ type: 'appointment', start: a.start, end: a.end, appointment: a })),
    ...timed.map((e): TimelineItem => ({ type: 'event', start: e.start, end: e.end, event: e })),
    ...free,
  ].sort((a, b) => a.start.localeCompare(b.start) || order[a.type] - order[b.type])
}

const HALF_HOUR_MS = 30 * 60_000
const nextHalfHour = (instant: Instant): Instant =>
  new Date(Math.ceil(Date.parse(instant) / HALF_HOUR_MS) * HALF_HOUR_MS).toISOString()
