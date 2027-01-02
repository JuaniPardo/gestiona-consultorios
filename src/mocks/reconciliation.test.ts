import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@/core/auth/types'
import { ApiError, authToken, request } from '@/core/http/client'
import { addDays, dayRange, startOfWeek, today } from '@/core/time'
import { agendaApi } from '@/modules/agenda/service'
import { reconciliationApi as api } from '@/modules/reconciliation/service'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const monday = () => startOfWeek(addDays(today(CORVERA.timezone), 7))
const range = () => dayRange(monday(), CORVERA.timezone, 7)
const week = () => api.week(ORG, range())
const row = async (text: string) => (await week()).appointments.find((a) => a.originalText === text)!
const signIn = async (userId: string) => {
  const { token } = await request<{ token: string; session: Session }>('/session', { method: 'POST', body: { userId } })
  authToken.set(token)
}
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
/** Deja pasar el tiempo que tarda el envío simulado. */
const waitForSync = () => vi.setSystemTime(Date.now() + 10_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // Los ejemplos al azar dependen de la hora: a otras, la paciente ya tiene un turno ese lunes.
  vi.setSystemTime('2027-01-02T13:30:00Z')
  localStorage.clear()
  await resetDemo()
  await signIn(DEMO_USERS.patricia)
})
afterEach(() => vi.useRealTimers())

describe('completar turnos', () => {
  it('la semana trae al menos diez filas y el posible bloqueo', async () => {
    const { appointments, events } = await week()
    expect(appointments.filter((a) => a.completeness !== 'complete').length).toBeGreaterThanOrEqual(10)
    expect(events).toMatchObject([{ title: 'Mantenimiento láser', possibleBlock: true, classifiedAsBlock: false }])
  })

  it('completa sin confirmar y enriquece una sola vez el mismo evento', async () => {
    const maria = await row('María Botox')
    const events = await db.googleEvents.count()
    const original = (await api.googleEvent(ORG, maria.id)).event!
    const body = { version: maria.version, patientId: 'pat_001', serviceId: 'srv_botox' }
    await request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })
    expect((await failure(api.complete(ORG, maria.id, body))).code).toBe('network')
    const saved = await api.complete(ORG, maria.id, body)
    expect(saved).toMatchObject({ completeness: 'complete', confirmation: 'not_requested', originalText: 'María Botox', version: 2 })

    expect(await api.googleEvent(ORG, maria.id)).toMatchObject({ pending: true, event: { summary: 'María Botox' } })
    waitForSync()
    await Promise.all([week(), week(), api.googleEvent(ORG, maria.id)])
    const { event, pending } = await api.googleEvent(ORG, maria.id)
    expect(pending).toBe(false)
    expect(event).toMatchObject({ id: original.id, summary: 'María F. · Pendiente', start: original.start })
    expect(event!.history.map((v) => v.summary)).toEqual(['María Botox', 'María F. · Pendiente'])
    expect(await db.googleEvents.count()).toBe(events)
  })

  it('deshacer devuelve la reserva y el título original', async () => {
    const maria = await row('María Botox')
    const saved = await api.complete(ORG, maria.id, { version: 1, patientId: 'pat_001', serviceId: 'srv_botox' })
    waitForSync()
    await week()
    const undone = await api.unlink(ORG, maria.id, saved.version)
    expect(undone).toMatchObject({ completeness: 'basic', originalText: 'María Botox' })
    expect(undone.patientId).toBeUndefined()
    waitForSync()
    expect((await api.googleEvent(ORG, maria.id)).event).toMatchObject({ summary: 'María Botox', description: '' })
  })

  it('un turno creado en la app genera un solo evento', async () => {
    const { slots } = await agendaApi.availability(ORG, { from: addDays(monday(), 7), days: 7, durationMin: 30, professionalId: 'pro_patricia' })
    const slot = slots.find((s) => !s.warnings.length)!
    const created = await agendaApi.create(ORG, { start: slot.start, end: slot.end, professionalId: 'pro_patricia', originalText: 'Nueva' }, 'k')
    expect((await api.googleEvent(ORG, created.id)).event).toBeNull()
    waitForSync()
    await Promise.all([api.googleEvent(ORG, created.id), api.googleEvent(ORG, created.id)])
    expect(await db.googleEvents.where('appointmentId').equals(created.id).count()).toBe(1)
  })

  it('avisa si la paciente ya tiene turno ese día y permite mantener ambos', async () => {
    // Ficha propia: según el día, las de ejemplo ya pueden tener otro turno ese lunes.
    await db.patients.add({ ...(await db.patients.get('pat_005'))!, id: 'pat_sin_turnos' })
    const [maria, ana] = [await row('María Botox'), await row('Ana Pérez')]
    await api.complete(ORG, ana.id, { version: 1, patientId: 'pat_sin_turnos' })
    const error = await failure(api.complete(ORG, maria.id, { version: 1, patientId: 'pat_sin_turnos' }))
    expect(error.code).toBe('possible_duplicate')
    expect(error.details).toMatchObject({ appointments: [{ id: ana.id }] })
    await api.complete(ORG, maria.id, { version: 1, patientId: 'pat_sin_turnos', acceptSameDay: true })
  })

  it('cambiar de paciente borra la confirmación de la anterior; sumar el servicio la conserva', async () => {
    const maria = await row('María Botox')
    await api.complete(ORG, maria.id, { version: 1, patientId: 'pat_001' })
    await agendaApi.update(ORG, maria.id, { version: 2, confirmation: 'confirmed' })
    const withService = await api.complete(ORG, maria.id, { version: 3, patientId: 'pat_001', serviceId: 'srv_botox' })
    expect(withService.confirmation).toBe('confirmed')
    const other = await api.complete(ORG, maria.id, { version: 4, patientId: 'pat_002', serviceId: 'srv_botox', acceptSameDay: true })
    expect(other.confirmation).toBe('not_requested')
  })

  it('no pisa un cambio ajeno ni acepta fichas de otra institución', async () => {
    const maria = await row('María Botox')
    await agendaApi.update(ORG, maria.id, { version: 1, administrativeNote: 'x' })
    expect((await failure(api.complete(ORG, maria.id, { version: 1, patientId: 'pat_001' }))).code).toBe('version_mismatch')
    await db.patients.update('pat_002', { organizationId: 'org_otra' })
    expect((await failure(api.complete(ORG, maria.id, { version: 2, patientId: 'pat_002' }))).code).toBe('not_found')
  })
})

describe('clasificar eventos', () => {
  it('como bloqueo sale de pendientes y se puede deshacer', async () => {
    const event = (await week()).events[0]!
    await api.classify(ORG, event.id, 'block')
    expect((await week()).events[0]!.classifiedAsBlock).toBe(true)
    await api.classify(ORG, event.id, null)
    expect((await week()).events[0]!.classifiedAsBlock).toBe(false)
  })

  it('como turno conserva el horario y el mismo evento de Google', async () => {
    const event = (await week()).events[0]!
    const events = await db.googleEvents.count()
    await api.classify(ORG, event.id, 'appointment')
    await api.classify(ORG, event.id, 'appointment')
    const after = await week()
    expect(after.events).toEqual([])
    const converted = after.appointments.filter((a) => a.convertedFromEventId === event.id)
    expect(converted).toMatchObject([{ originalText: 'Mantenimiento láser', start: event.start }])
    waitForSync()
    expect((await api.googleEvent(ORG, converted[0]!.id)).event!.history).toHaveLength(1)
    expect(await db.googleEvents.count()).toBe(events)
    await api.classify(ORG, event.id, null)
    expect((await week()).events).toHaveLength(1)
  })
})

describe('permisos y diccionario', () => {
  it('recepción completa; plataforma no accede', async () => {
    await signIn(DEMO_USERS.receptionist)
    const maria = await row('María Botox')
    await api.complete(ORG, maria.id, { version: 1, patientId: 'pat_001' })
    await signIn(DEMO_USERS.platform)
    expect((await failure(week())).code).toBe('permission_denied')
    expect((await failure(api.googleEvent(ORG, maria.id))).code).toBe('permission_denied')
  })

  it('una abreviatura nueva cambia la sugerencia', async () => {
    const { suggestion } = await row('Ana Pérez')
    expect(suggestion.patient?.id).toBe('pat_005')
    expect(suggestion.serviceId).toBeUndefined()
    await api.setAliases(ORG, 'srv_control', ['perez'])
    expect((await row('Ana Pérez')).suggestion.serviceId).toBe('srv_control')
  })
})
