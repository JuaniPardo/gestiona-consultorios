import { describe, expect, it } from 'vitest'
import { localTimeOf, toInstant } from '@/core/time'
import type { Service } from '@/modules/catalog/types'
import type { AppointmentView, Slot } from '../types'
import { interpretText } from './interpret'
import { slotsToText } from './shareText'
import { buildTimeline } from './timeline'

const tz = 'America/La_Paz'
const service = (name: string, aliases: string[]): Service => ({ id: name, organizationId: 'o', name, durationMin: 30, aliases })
const services = [
  service('Ácido hialurónico', ['relleno', 'ah']),
  service('Relleno de labios', ['labios', 'relleno labios']),
  service('Toxina botulínica', ['botox', 'btx']),
]
const read = (text: string) => {
  const { who, service: found } = interpretText(text, services)
  return [who, found?.name]
}

describe('interpretar lo anotado', () => {
  it.each([
    ['María Botox', 'María', 'Toxina botulínica'],
    ['BTX María José Arce', 'María José Arce', 'Toxina botulínica'],
    ['Carla relleno labios', 'Carla', 'Relleno de labios'],
    ['Ana Pérez', 'Ana Pérez', undefined],
    ['Ahmed', 'Ahmed', undefined],
    ['', '', undefined],
  ])('«%s»', (text, who, name) => expect(read(text)).toEqual([who, name]))
})

describe('jornada', () => {
  const date = '2027-01-06'
  const at = (time: string) => toInstant(date, time, tz)
  const appointment = (from: string, to: string, attention = 'scheduled') =>
    ({ id: from, start: at(from), end: at(to), attention }) as AppointmentView
  const free = (appointments: AppointmentView[], now = '08:00') =>
    buildTimeline({
      date, timezone: tz, now: at(now), events: [], appointments, workingHours: [{ weekday: 3, from: '09:00', to: '12:00' }],
    })
      .filter((i) => i.type === 'free')
      .map((i) => `${localTimeOf(i.start, tz)}-${localTimeOf(i.end, tz)}`)

  it('muestra los huecos entre turnos', () =>
    expect(free([appointment('09:30', '10:00'), appointment('11:00', '12:00')])).toEqual(['09:00-09:30', '10:00-11:00']))
  it('un turno cancelado deja el hueco', () => expect(free([appointment('09:00', '12:00', 'cancelled')])).toEqual(['09:00-12:00']))
  it('no ofrece lo que ya pasó', () => expect(free([], '10:10')).toEqual(['10:30-12:00']))
  it('ignora huecos muy cortos', () => expect(free([appointment('09:15', '11:45')])).toEqual([]))
})

it('el texto para compartir no revela compromisos', () => {
  const slot = (day: string, time: string): Slot => ({
    start: toInstant(day, time, tz), end: toInstant(day, time, tz), warnings: [{ kind: 'event', message: 'Reunión del colegio' }],
  })
  const text = slotsToText([slot('2027-01-07', '09:00'), slot('2027-01-06', '16:00'), slot('2027-01-06', '15:30')], tz)
  expect(text).toBe(
    'Hola, tengo estos horarios disponibles:\n• Miércoles 6 de enero: 15:30 o 16:00\n• Jueves 7 de enero: 09:00\n¿Cuál te queda mejor?',
  )
})
