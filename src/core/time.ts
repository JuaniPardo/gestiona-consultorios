import dayjs, { type Dayjs } from 'dayjs'
import 'dayjs/locale/es'
import timezone from 'dayjs/plugin/timezone'
import utc from 'dayjs/plugin/utc'
import { capitalize } from './text'

dayjs.extend(utc)
dayjs.extend(timezone)
dayjs.locale('es')

/**
 * Convención de fechas
 * - `Instant`: ISO en UTC. Así viajan y se guardan los turnos.
 * - `LocalDate`: «YYYY-MM-DD» en la zona del consultorio.
 * - `LocalTime`: «HH:mm» en la zona del consultorio.
 * La zona horaria siempre es la de la organización, nunca la del dispositivo.
 */
export type Instant = string
export type LocalDate = string
export type LocalTime = string

export const toZoned = (instant: Instant, tz: string): Dayjs => dayjs(instant).tz(tz)

export const toInstant = (date: LocalDate, time: LocalTime, tz: string): Instant =>
  dayjs.tz(`${date} ${time}`, 'YYYY-MM-DD HH:mm', tz).toISOString()

export const localDateOf = (instant: Instant, tz: string): LocalDate => toZoned(instant, tz).format('YYYY-MM-DD')
export const localTimeOf = (instant: Instant, tz: string): LocalTime => toZoned(instant, tz).format('HH:mm')

export const nowInstant = (): Instant => new Date().toISOString()
export const today = (tz: string): LocalDate => localDateOf(nowInstant(), tz)

export const addMinutes = (instant: Instant, minutes: number): Instant =>
  new Date(Date.parse(instant) + minutes * 60_000).toISOString()

export const minutesBetween = (start: Instant, end: Instant): number =>
  Math.round((Date.parse(end) - Date.parse(start)) / 60_000)

/** Operaciones sobre fechas de calendario, sin zona horaria. */
export const addDays = (date: LocalDate, days: number): LocalDate =>
  dayjs.utc(date).add(days, 'day').format('YYYY-MM-DD')

export const addMonths = (date: LocalDate, months: number): LocalDate =>
  dayjs.utc(date).add(months, 'month').format('YYYY-MM-DD')

/** 0 = domingo … 6 = sábado. */
export const weekdayOf = (date: LocalDate): number => dayjs.utc(date).day()

export const startOfWeek = (date: LocalDate): LocalDate => addDays(date, -((weekdayOf(date) + 6) % 7))

export const daysFrom = (date: LocalDate, count: number): LocalDate[] =>
  Array.from({ length: count }, (_, i) => addDays(date, i))

export const isLocalDate = (value: unknown): value is LocalDate =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs.utc(value).format('YYYY-MM-DD') === value

/** Intervalo [inicio, fin) en instantes que cubre los días pedidos. */
export const dayRange = (from: LocalDate, tz: string, count = 1): { from: Instant; to: Instant } => ({
  from: toInstant(from, '00:00', tz),
  to: toInstant(addDays(from, count), '00:00', tz),
})

export const overlaps = (a: { start: Instant; end: Instant }, b: { start: Instant; end: Instant }): boolean =>
  Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end)

/** «Miércoles 6 de enero» */
export const formatLongDate = (date: LocalDate): string =>
  capitalize(dayjs.utc(date).locale('es').format('dddd D [de] MMMM'))

/** «mié 6 ene» */
export const formatShortDate = (date: LocalDate): string =>
  dayjs.utc(date).locale('es').format('ddd D MMM').replace(/\./g, '')

export const formatMonth = (date: LocalDate): string => capitalize(dayjs.utc(date).locale('es').format('MMMM YYYY'))

/** «4 al 10 de enero». Nombra ambos meses si cambia, y el año si no es el actual. */
export const formatWeek = (weekStart: LocalDate): string => {
  const from = dayjs.utc(weekStart).locale('es')
  const to = from.add(6, 'day')
  const start = from.year() !== to.year() ? 'D [de] MMMM [de] YYYY' : from.month() !== to.month() ? 'D [de] MMMM' : 'D'
  const end = from.year() !== to.year() || to.year() !== dayjs().year() ? 'D [de] MMMM [de] YYYY' : 'D [de] MMMM'
  return `${from.format(start)} al ${to.format(end)}`
}

/** «Hoy», «Mañana» o la fecha corta. */
export const formatRelativeDate = (date: LocalDate, tz: string): string => {
  const base = today(tz)
  if (date === base) return 'Hoy'
  if (date === addDays(base, 1)) return 'Mañana'
  return capitalize(formatShortDate(date))
}

export const formatDuration = (minutes: number): string => {
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`
}
