import { localDateOf, localTimeOf, toInstant, type Instant } from '@/core/time'

/**
 * El calendario trabaja con la hora escrita del consultorio, sin zona. Así una
 * MacBook en otro país muestra y mueve los turnos en la hora correcta.
 */
export const toWallTime = (instant: Instant, tz: string): string =>
  `${localDateOf(instant, tz)}T${localTimeOf(instant, tz)}:00`

/** Acepta «2027-01-04T09:30:00» con o sin sufijo: solo cuenta la hora escrita. */
export const fromWallTime = (wall: string, tz: string): Instant => toInstant(wall.slice(0, 10), wall.slice(11, 16), tz)
