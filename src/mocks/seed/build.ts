import type { User } from '@/core/auth/types'
import { addDays, addMinutes, minutesBetween, overlaps, toInstant, weekdayOf, type Instant, type LocalDate } from '@/core/time'
import type { Appointment, CalendarEvent, CalendarSource } from '@/modules/agenda/types'
import type { Professional, Service } from '@/modules/catalog/types'
import type { Patient } from '@/modules/patients/types'
import { exampleAvatar } from './avatars'
import type { MembershipRow } from '../db'
import { CORVERA, CORVERA_HOURS, CORVERA_SERVICES, HOLIDAYS } from './corvera'

/** Generador con semilla: la misma fecha produce siempre la misma demo. */
function randomizer(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    chance: (p: number) => next() < p,
    int: (max: number) => Math.floor(next() * max),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  }
}

const FIRST_NAMES =
  'Ana Carla Lucía Gabriela Daniela Valeria Claudia Paola Andrea Silvia Mónica Verónica Natalia Carolina Alejandra Fernanda Camila Rosa Elena Marcela Jimena Roxana Patricio Sergio Diego Noelia Karen Tatiana Micaela Ximena'.split(' ')
const LAST_NAMES =
  'Rojas Vargas Quiroga Mendoza Suárez Flores Gutiérrez Salinas Arce Peña Montaño Céspedes Aguilar Ribera Justiniano Paz Soliz Terrazas Camacho Zambrana'.split(' ')

/**
 * Los celulares bolivianos empiezan con 6 o 7. Estos empiezan con 5 para que
 * ningún mensaje de prueba pueda llegarle a una persona real.
 */
const fakePhone = (n: number) => `+591 50${String(10_000 + ((n * 7_919) % 89_999)).padStart(6, '0')}`

export const DEMO_USERS = {
  patricia: 'user_patricia',
  owner: 'user_titular',
  receptionist: 'user_recepcion',
  platform: 'user_plataforma',
} as const

export interface SeedData {
  users: User[]
  memberships: MembershipRow[]
  professionals: Professional[]
  services: Service[]
  patients: Patient[]
  appointments: Appointment[]
  calendarSources: CalendarSource[]
  calendarEvents: CalendarEvent[]
}

const PAST_DAYS = 150
const FUTURE_DAYS = 45

export function buildSeed(todayDate: LocalDate, now: Instant): SeedData {
  const organizationId = CORVERA.id
  const tz = CORVERA.timezone
  const rnd = randomizer(20270101)
  const at = (date: LocalDate, time: string) => toInstant(date, time, tz)
  const createdAt = at(addDays(todayDate, -PAST_DAYS), '09:00')

  const users: User[] = [
    { id: DEMO_USERS.patricia, name: 'Patricia' },
    { id: DEMO_USERS.owner, name: 'Marta' },
    { id: DEMO_USERS.receptionist, name: 'Sofía' },
    { id: DEMO_USERS.platform, name: 'Juan', platformRole: 'SUPER_ADMIN' },
  ]
  const professional: Professional = {
    id: 'pro_patricia',
    organizationId,
    userId: DEMO_USERS.patricia,
    name: 'Patricia',
    workingHours: CORVERA_HOURS,
  }
  const memberships: MembershipRow[] = [
    { userId: DEMO_USERS.patricia, organizationId, roles: ['OWNER', 'DOCTOR'], professionalId: professional.id },
    { userId: DEMO_USERS.owner, organizationId, roles: ['OWNER'] },
    { userId: DEMO_USERS.receptionist, organizationId, roles: ['RECEPTIONIST'] },
  ]
  const services: Service[] = CORVERA_SERVICES.map(({ key, ...s }) => ({ id: `srv_${key}`, organizationId, ...s }))

  // ---- Pacientes: 100, con homónimas, teléfono compartido y datos parciales
  const people: Pick<Patient, 'firstName' | 'lastName' | 'phone'>[] = [
    { firstName: 'María', lastName: 'Fernández', phone: '+591 50123456' },
    { firstName: 'María', lastName: 'Flores', phone: '+591 50778812' },
    { firstName: 'María José', lastName: 'Arce', phone: '+591 50314420' },
    { firstName: 'María', lastName: 'Fernández', phone: '+591 50689071' },
    { firstName: 'Ana', lastName: 'Pérez', phone: '+591 50451203' },
    { firstName: 'Carla', lastName: 'Montaño', phone: '+591 50993017' },
    { firstName: 'Lucía', lastName: 'Salinas', phone: '+591 50236644' },
    { firstName: 'Julia', lastName: 'Salinas', phone: '+591 50236644' },
    { firstName: 'Carla' },
    { firstName: 'Roxana', phone: '+591 50801188' },
  ]
  const seen = new Set(people.map((p) => `${p.firstName} ${p.lastName}`))
  while (people.length < 100) {
    const firstName = rnd.pick(FIRST_NAMES)
    const lastName = rnd.pick(LAST_NAMES)
    if (seen.has(`${firstName} ${lastName}`)) continue
    seen.add(`${firstName} ${lastName}`)
    people.push({ firstName, lastName, phone: rnd.chance(0.92) ? fakePhone(people.length) : undefined })
  }
  const patients: Patient[] = people.map((p, i) => ({
    id: `pat_${String(i + 1).padStart(3, '0')}`,
    organizationId,
    ...p,
    // Algunas sin foto: es opcional.
    avatarId: i % 3 === 0 ? exampleAvatar(`pat_${i}`) : undefined,
    createdAt,
    updatedAt: createdAt,
    version: 1,
  }))

  // ---- Calendarios y compromisos (AG-02)
  const mine = { organizationId, visible: true, privateToUserId: DEMO_USERS.patricia }
  const calendarSources: CalendarSource[] = [
    { id: 'cal_practice', organizationId, name: 'Consultorio', kind: 'practice', effect: 'block', visible: true },
    { ...mine, id: 'cal_personal', name: 'Personal de Patricia', kind: 'personal', effect: 'block' },
    { ...mine, id: 'cal_family', name: 'Familiar', kind: 'family', effect: 'warn' },
    { id: 'cal_training', organizationId, name: 'Cursos', kind: 'training', effect: 'block', visible: true },
    { id: 'cal_holidays', organizationId, name: 'Feriados', kind: 'holidays', effect: 'inform', visible: true },
  ]
  const calendarEvents: CalendarEvent[] = []
  const addEvent = (sourceId: string, title: string, start: Instant, end: Instant, allDay = false) =>
    calendarEvents.push({ id: `evt_${calendarEvents.length + 1}`, organizationId, sourceId, title, start, end, allDay })

  for (const [date, title] of HOLIDAYS) {
    addEvent('cal_holidays', title, at(date, '00:00'), at(addDays(date, 1), '00:00'), true)
  }
  for (let d = -PAST_DAYS; d <= FUTURE_DAYS; d++) {
    const date = addDays(todayDate, d)
    const weekday = weekdayOf(date)
    if (weekday === 2) addEvent('cal_family', 'Llevar a los chicos a natación', at(date, '16:30'), at(date, '17:30'))
    if (weekday === 4) addEvent('cal_family', 'Reunión del colegio', at(date, '11:30'), at(date, '12:30'))
    if (weekday === 3) addEvent('cal_personal', 'Gimnasio', at(date, '09:00'), at(date, '10:00'))
    if (weekday === 5 && d > 7 && d <= 14) addEvent('cal_training', 'Curso de actualización', at(date, '14:00'), at(date, '17:00'))
  }

  // El próximo lunes reproduce la tabla de «Completar turnos» (sección 05).
  let monday = addDays(todayDate, 1)
  while (weekdayOf(monday) !== 1) monday = addDays(monday, 1)
  addEvent('cal_practice', 'Mantenimiento láser', at(monday, '12:00'), at(monday, '12:30'))

  // ---- Turnos
  const appointments: Appointment[] = []
  const blocks = calendarEvents.filter((e) => ['cal_practice', 'cal_personal', 'cal_training'].includes(e.sourceId))

  const add = (start: Instant, minutes: number, extra: Partial<Appointment>) => {
    const end = addMinutes(start, minutes)
    const past = Date.parse(end) < Date.parse(now)
    const roll = past ? rnd.int(100) : 0
    const bookedAt = addMinutes(start < now ? start : now, -3 * 24 * 60)
    // Sin usar el generador: sumar la seña no cambia el resto de los datos de ejemplo.
    const deposited = Boolean(extra.patientId) && appointments.length % 3 !== 0
    appointments.push({
      id: `apt_${String(appointments.length + 1).padStart(4, '0')}`,
      organizationId,
      professionalId: professional.id,
      start,
      end,
      originalText: '',
      origin: 'google',
      deposit: deposited ? 'received' : 'pending',
      // Algunas quedan sin monto, como puede pasar en la práctica.
      depositAmountCents: deposited ? [10_000, 15_000, undefined, 20_000][appointments.length % 4] : undefined,
      depositRecordedAt: deposited ? bookedAt : undefined,
      confirmation: past ? 'confirmed' : 'not_requested',
      attention: !past ? 'scheduled' : roll < 5 ? 'no_show' : roll < 11 ? 'cancelled' : 'attended',
      sync: 'synced',
      version: 1,
      createdAt: bookedAt,
      updatedAt: bookedAt,
      ...extra,
    })
  }

  add(at(monday, '09:00'), 60, { originalText: 'María Botox' })
  add(at(monday, '10:00'), 60, { originalText: 'Carla labios' })
  add(at(monday, '11:00'), 60, { originalText: 'Ana Pérez' })

  const holidayDates = new Set(HOLIDAYS.map(([date]) => date))
  const serviceByKey = new Map(CORVERA_SERVICES.map((s, i) => [s.key, services[i]!]))
  const frequent = ['botox', 'botox', 'botox', 'labios', 'hialuronico', 'laser', 'laser', 'valoracion', 'control']

  for (let d = -PAST_DAYS; d <= FUTURE_DAYS; d++) {
    const date = addDays(todayDate, d)
    // Hoy siempre tiene turnos, aunque sea feriado, para que la demo muestre algo.
    if (d !== 0 && holidayDates.has(date)) continue
    // La agenda se va vaciando hacia adelante, como en la vida real.
    const density = d <= 2 ? 0.62 : d <= 8 ? 0.4 : 0.2
    for (const block of CORVERA_HOURS.filter((h) => h.weekday === weekdayOf(date))) {
      const blockEnd = at(date, block.to)
      // La mañana de ese lunes ya tiene las reservas de ejemplo.
      let start = at(date, date === monday ? '12:30' : block.from)
      while (minutesBetween(start, blockEnd) >= 30) {
        const key = rnd.chance(0.75) ? rnd.pick(frequent) : rnd.pick(CORVERA_SERVICES).key
        const service = serviceByKey.get(key)!
        const interval = { start, end: addMinutes(start, service.durationMin) }
        const fits = interval.end <= blockEnd && !blocks.some((b) => overlaps(b, interval))
        if (!fits || !rnd.chance(density)) {
          start = addMinutes(start, 30)
          continue
        }
        // Un tercio de las pacientes concentra las visitas: así hay historial recurrente.
        const patient = rnd.chance(0.6) ? patients[rnd.int(33)]! : rnd.pick(patients)
        const unidentified = d >= 0 && rnd.chance(0.35)
        const withoutService = d >= 0 && rnd.chance(0.15)
        add(start, service.durationMin, {
          originalText: `${patient.firstName} ${service.aliases[0]}`,
          patientId: unidentified ? undefined : patient.id,
          serviceId: unidentified || withoutService ? undefined : service.id,
          ...(d > 0 && d <= 2 && !unidentified && { confirmation: rnd.chance(0.6) ? 'confirmed' : 'pending' }),
        })
        start = interval.end
      }
    }
  }

  return { users, memberships, professionals: [professional], services, patients, appointments, calendarSources, calendarEvents }
}
