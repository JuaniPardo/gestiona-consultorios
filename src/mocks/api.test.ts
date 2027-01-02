import { beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '@/core/auth/types'
import { ApiError, authToken, request } from '@/core/http/client'
import { addDays, dayRange, localDateOf, localTimeOf, toInstant, today, weekdayOf } from '@/core/time'
import { agendaApi } from '@/modules/agenda/service'
import type { AppointmentView, SlotTakenDetails } from '@/modules/agenda/types'
import { patientsApi } from '@/modules/patients/service'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const tz = CORVERA.timezone
const signIn = async (userId: string) => {
  const result = await request<{ token: string; session: Session }>('/session', { method: 'POST', body: { userId } })
  authToken.set(result.token)
  return result.session
}
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const nextWeekday = (weekday: number, minDays = 1) => {
  let date = addDays(today(tz), minDays)
  while (weekdayOf(date) !== weekday) date = addDays(date, 1)
  return date
}
const freeSlot = async (durationMin = 30) => {
  const { slots } = await agendaApi.availability(ORG, {
    from: addDays(today(tz), 9), days: 14, durationMin, professionalId: 'pro_patricia',
  })
  return slots.find((s) => s.warnings.length === 0)!
}
const input = (slot: { start: string; end: string }, originalText = 'María Botox') => ({
  start: slot.start, end: slot.end, originalText, professionalId: 'pro_patricia',
})
const count = () => db.appointments.count()

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  await signIn(DEMO_USERS.patricia)
})

describe('datos de ejemplo', () => {
  it('siembra 100 pacientes y nunca superpone turnos', async () => {
    expect((await patientsApi.list(ORG, {})).total).toBe(100)
    const rows = (await db.appointments.orderBy('[organizationId+start]').toArray()).filter((a) => a.attention !== 'cancelled')
    expect(rows.length).toBeGreaterThan(300)
    rows.slice(1).forEach((a, i) => expect(a.start >= rows[i]!.end).toBe(true))
  })

  it('el próximo lunes reproduce las reservas a completar de la guía', async () => {
    const list = await agendaApi.list(ORG, dayRange(nextWeekday(1), tz))
    expect(list.slice(0, 3).map((a) => [localTimeOf(a.start, tz), a.originalText, a.completeness])).toEqual([
      ['09:00', 'María Botox', 'basic'],
      ['10:00', 'Carla labios', 'basic'],
      ['11:00', 'Ana Pérez', 'basic'],
    ])
  })

  it('los teléfonos no pueden pertenecer a una persona real', async () => {
    for (const p of await db.patients.toArray()) if (p.phone) expect(p.phone).toMatch(/^\+591 50\d{6}$/)
  })
})

describe('reservar', () => {
  it('guarda el texto original sin crear una ficha', async () => {
    const created = await agendaApi.create(ORG, input(await freeSlot()), 'k1')
    expect(created).toMatchObject({ originalText: 'María Botox', completeness: 'basic', confirmation: 'not_requested' })
    expect(await db.patients.count()).toBe(100)
  })

  it('rechaza un horario ocupado y ofrece alternativas libres', async () => {
    const slot = await freeSlot()
    await agendaApi.create(ORG, input(slot), 'k1')
    const error = await failure(agendaApi.create(ORG, { ...input(slot, 'Otra'), acceptWarnings: true }, 'k2'))
    expect(error.code).toBe('slot_taken')
    const { alternatives } = error.details as SlotTakenDetails
    expect(alternatives.length).toBeGreaterThan(0)
    expect(alternatives.some((a) => a.start === slot.start)).toBe(false)
  })

  it('reintentar tras perder la respuesta no duplica', async () => {
    const before = await count()
    const slot = await freeSlot()
    await request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })
    expect((await failure(agendaApi.create(ORG, input(slot), 'k1'))).code).toBe('network')
    await agendaApi.create(ORG, input(slot), 'k1')
    expect(await count()).toBe(before + 1)
  })

  it('dos toques simultáneos crean un solo turno', async () => {
    const before = await count()
    const slot = await freeSlot()
    const [a, b] = await Promise.all([agendaApi.create(ORG, input(slot), 'k1'), agendaApi.create(ORG, input(slot), 'k1')])
    expect(a.id).toBe(b.id)
    expect(await count()).toBe(before + 1)
  })

  it('pide confirmar ante un compromiso familiar', async () => {
    const tuesday = nextWeekday(2, 10)
    const slot = { start: toInstant(tuesday, '16:30', tz), end: toInstant(tuesday, '17:00', tz) }
    await db.appointments.where('[organizationId+start]').between([ORG, toInstant(tuesday, '00:00', tz)], [ORG, toInstant(tuesday, '23:59', tz)]).delete()
    const error = await failure(agendaApi.create(ORG, input(slot), 'k1'))
    expect(error.code).toBe('availability_warning')
    await agendaApi.create(ORG, { ...input(slot), acceptWarnings: true }, 'k1')
  })
})

describe('mover y editar', () => {
  const book = async (): Promise<AppointmentView> => agendaApi.create(ORG, input(await freeSlot()), 'k1')

  it('conserva lo ingresado y pide reconfirmar', async () => {
    const booked = await book()
    const confirmed = await agendaApi.update(ORG, booked.id, { version: 1, confirmation: 'confirmed' })
    const slot = await freeSlot()
    const moved = await agendaApi.update(ORG, booked.id, { version: confirmed.version, start: slot.start, end: slot.end })
    expect(moved).toMatchObject({ start: slot.start, originalText: 'María Botox', confirmation: 'pending' })
  })

  it('no pisa un cambio ajeno, pero acepta repetir el propio', async () => {
    const booked = await book()
    await agendaApi.update(ORG, booked.id, { version: 1, administrativeNote: 'Llega tarde' })
    await agendaApi.update(ORG, booked.id, { version: 1, administrativeNote: 'Llega tarde' })
    const error = await failure(agendaApi.update(ORG, booked.id, { version: 1, administrativeNote: 'Otra' }))
    expect(error.code).toBe('version_mismatch')
  })

  it('cancelar libera el horario', async () => {
    const booked = await book()
    await agendaApi.update(ORG, booked.id, { version: 1, attention: 'cancelled' })
    expect((await freeSlot()).start).toBe(booked.start)
  })
})

describe('permisos en cada solicitud', () => {
  it('recepción ve el compromiso sin su título', async () => {
    const range = dayRange(today(tz), tz, 14)
    const titles = async () =>
      (await agendaApi.calendar(ORG, range)).events.filter((e) => e.sourceKind === 'family').map((e) => e.title)
    expect(await titles()).toContain('Reunión del colegio')
    await signIn(DEMO_USERS.receptionist)
    expect(new Set(await titles())).toEqual(new Set(['Compromiso']))
  })

  it('plataforma no lee turnos ni pacientes, y una institución ajena responde igual', async () => {
    await signIn(DEMO_USERS.platform)
    expect((await failure(agendaApi.list(ORG, dayRange(today(tz), tz)))).code).toBe('permission_denied')
    expect((await failure(patientsApi.list(ORG, {}))).code).toBe('permission_denied')
    expect((await failure(patientsApi.list('org_inexistente', {}))).code).toBe('permission_denied')
  })

  it('no devuelve una ficha de otra institución', async () => {
    await db.patients.update('pat_001', { organizationId: 'org_otra' })
    expect((await failure(patientsApi.get(ORG, 'pat_001'))).code).toBe('not_found')
    const error = await failure(agendaApi.create(ORG, { ...input(await freeSlot()), patientId: 'pat_001' }, 'k1'))
    expect(error.code).toBe('not_found')
  })
})

describe('otros estados', () => {
  it('avisa si un calendario no responde', async () => {
    await request('/demo/settings', { method: 'PATCH', body: { unavailableSourceIds: ['cal_family'] } })
    const result = await agendaApi.availability(ORG, {
      from: localDateOf(new Date().toISOString(), tz), days: 7, durationMin: 30, professionalId: 'pro_patricia',
    })
    expect(result.unavailableSources).toEqual(['Familiar'])
  })

  it('advierte una posible paciente duplicada y permite seguir', async () => {
    const data = { firstName: 'Mariana', phone: '50123456' }
    expect((await failure(patientsApi.create(ORG, data, { idempotencyKey: 'p1' }))).code).toBe('possible_duplicate')
    const created = await patientsApi.create(ORG, data, { idempotencyKey: 'p1', acceptDuplicates: true })
    expect(created.firstName).toBe('Mariana')
  })
})
