import { describe, expect, it } from 'vitest'
import { localTimeOf, toInstant } from '@/core/time'
import type { CalendarEventView } from '../types'
import { checkInterval, findSlots, nearestSlots, type AvailabilityContext } from './availability'

const tz = 'America/La_Paz'
const date = '2027-01-06' // miércoles
const at = (time: string, day = date) => toInstant(day, time, tz)
const event = (effect: CalendarEventView['effect'], from: string, to: string): CalendarEventView => ({
  id: effect, organizationId: 'o', sourceId: 's', sourceName: 'x', sourceKind: 'family', allDay: false,
  title: 'Compromiso', effect, start: at(from), end: at(to),
})
const context = (extra: Partial<AvailabilityContext> = {}): AvailabilityContext => ({
  timezone: tz,
  workingHours: [
    { weekday: 3, from: '09:00', to: '12:00' },
    { weekday: 3, from: '15:00', to: '18:00' },
  ],
  appointments: [],
  events: [],
  now: at('08:00'),
  ...extra,
})
const times = (ctx: AvailabilityContext, durationMin = 60, dayPart?: 'morning' | 'afternoon') =>
  findSlots({ from: date, days: 1, durationMin, dayPart }, ctx).map((s) => localTimeOf(s.start, tz))

describe('disponibilidad', () => {
  it('respeta la jornada y el corte del mediodía', () =>
    expect(times(context())).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '15:00', '15:30', '16:00', '16:30', '17:00']))

  it('filtra por franja', () => expect(times(context(), 60, 'afternoon')[0]).toBe('15:00'))

  it('un turno ocupa su intervalo exacto, sin márgenes', () => {
    const appointments = [{ id: 'a', start: at('10:00'), end: at('11:00'), attention: 'scheduled' as const }]
    expect(times(context({ appointments }), 60, 'morning')).toEqual(['09:00', '11:00'])
  })

  it('un turno cancelado libera el horario', () => {
    const appointments = [{ id: 'a', start: at('09:00'), end: at('12:00'), attention: 'cancelled' as const }]
    expect(times(context({ appointments }), 60, 'morning')).toHaveLength(5)
  })

  it('al mover, el propio turno no cuenta como ocupado', () => {
    const appointments = [{ id: 'a', start: at('09:00'), end: at('12:00'), attention: 'scheduled' as const }]
    expect(times(context({ appointments, excludeAppointmentId: 'a' }), 60, 'morning')).toHaveLength(5)
  })

  it('bloquear impide, advertir marca e informar no hace nada', () => {
    const slot = { start: at('10:00'), end: at('11:00') }
    expect(checkInterval(slot, context({ events: [event('block', '10:30', '11:30')] })).blocked).toBe(true)
    const warned = checkInterval(slot, context({ events: [event('warn', '10:30', '11:30')] }))
    expect(warned).toMatchObject({ blocked: false, warnings: [{ kind: 'event' }] })
    const informed = checkInterval(slot, context({ events: [event('inform', '00:00', '23:00')] }))
    expect(informed).toEqual({ blocked: false, warnings: [] })
  })

  it('no ofrece horarios pasados', () => expect(times(context({ now: at('15:10') }))[0]).toBe('15:30'))

  it('advierte fuera de horario sin impedirlo', () =>
    expect(checkInterval({ start: at('20:00'), end: at('21:00') }, context())).toMatchObject({
      blocked: false, warnings: [{ kind: 'outside_hours' }],
    }))

  it('sugiere primero los horarios cercanos del mismo día', () => {
    const slots = findSlots({ from: date, days: 8, durationMin: 60 }, context())
    expect(nearestSlots(slots, at('10:00'), tz, 2).map((s) => localTimeOf(s.start, tz))).toEqual(['09:30', '10:00'])
  })
})
