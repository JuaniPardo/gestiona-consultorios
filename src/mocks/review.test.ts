import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, authToken, request } from '@/core/http/client'
import { addDays, addMinutes, dayRange, today, toInstant, weekdayOf } from '@/core/time'
import { agendaApi } from '@/modules/agenda/service'
import type { AvailabilityWarningDetails } from '@/modules/agenda/types'
import { clinicalApi } from '@/modules/clinical/service'
import { patientsApi } from '@/modules/patients/service'
import { reconciliationApi } from '@/modules/reconciliation/service'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const tz = CORVERA.timezone
const tokenOf = (userId: string) => `demo:${userId}`
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
/** Un lunes lejano y vacío: cada prueba decide qué hay ese día. */
const emptyMonday = async () => {
  let date = addDays(today(tz), 20)
  while (weekdayOf(date) !== 1) date = addDays(date, 1)
  const { from, to } = dayRange(date, tz)
  await db.appointments.where('[organizationId+start]').between([ORG, from], [ORG, to]).delete()
  return date
}
const input = (date: string, time: string, extra: object = {}) => {
  const start = toInstant(date, time, tz)
  return { start, end: addMinutes(start, 30), professionalId: 'pro_patricia', originalText: 'María', ...extra }
}
const loseNextResponse = () => request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  authToken.set(tokenOf(DEMO_USERS.patricia))
})

describe('otro turno de la misma paciente ese día', () => {
  const warningsOf = (error: ApiError) => {
    expect(error.code).toBe('availability_warning')
    return (error.details as AvailabilityWarningDetails).warnings.map((w) => w.kind)
  }

  it('avisa al reservar, y deja seguir', async () => {
    const date = await emptyMonday()
    await agendaApi.create(ORG, input(date, '09:00', { patientId: 'pat_001' }), 'k1')
    const second = input(date, '11:00', { patientId: 'pat_001' })
    expect(warningsOf(await failure(agendaApi.create(ORG, second, 'k2')))).toEqual(['same_patient'])
    await agendaApi.create(ORG, { ...second, acceptWarnings: true }, 'k2')
    await agendaApi.create(ORG, input(date, '15:00', { patientId: 'pat_002' }), 'k3')
  })

  it('avisa al completar datos y al mover, pero no al editar otra cosa', async () => {
    const date = await emptyMonday()
    await agendaApi.create(ORG, input(date, '09:00', { patientId: 'pat_001' }), 'k1')
    const loose = await agendaApi.create(ORG, input(date, '11:00'), 'k2')
    expect(warningsOf(await failure(agendaApi.update(ORG, loose.id, { version: 1, patientId: 'pat_001' })))).toEqual(['same_patient'])
    const linked = await agendaApi.update(ORG, loose.id, { version: 1, patientId: 'pat_001', acceptWarnings: true })
    await agendaApi.update(ORG, loose.id, { version: linked.version, administrativeNote: 'Llega tarde' })

    const tuesday = { ...input(addDays(date, 1), '10:00', { patientId: 'pat_001' }), acceptWarnings: true }
    await db.appointments.where('[organizationId+start]').between([ORG, tuesday.start], [ORG, tuesday.end], true, false).delete()
    const other = await agendaApi.create(ORG, tuesday, 'k3')
    const { start, end } = input(date, '15:00')
    expect(warningsOf(await failure(agendaApi.update(ORG, other.id, { version: 1, start, end })))).toContain('same_patient')
  })
})

describe('identidad', () => {
  it('cambiar la paciente descarta la confirmación de la anterior', async () => {
    const booked = await agendaApi.create(ORG, input(await emptyMonday(), '09:00', { patientId: 'pat_001' }), 'k1')
    const confirmed = await agendaApi.update(ORG, booked.id, { version: 1, confirmation: 'confirmed' })
    const changed = await agendaApi.update(ORG, booked.id, { version: confirmed.version, patientId: 'pat_002' })
    expect(changed.confirmation).toBe('not_requested')
  })

  it('un turno sin texto no puede quedarse sin paciente', async () => {
    const booked = await agendaApi.create(ORG, input(await emptyMonday(), '09:00', { originalText: '', patientId: 'pat_001' }), 'k1')
    expect((await failure(agendaApi.update(ORG, booked.id, { version: 1, patientId: null }))).code).toBe('validation')
    expect((await failure(reconciliationApi.unlink(ORG, booked.id, 1))).code).toBe('validation')
    expect((await db.appointments.get(booked.id))!.patientId).toBe('pat_001')
  })

  it('deshacer conserva el servicio que ya estaba elegido', async () => {
    const booked = await agendaApi.create(ORG, input(await emptyMonday(), '09:00', { serviceId: 'srv_botox' }), 'k1')
    const done = await reconciliationApi.complete(ORG, booked.id, { version: 1, patientId: 'pat_001', serviceId: 'srv_labios' })
    const undone = await reconciliationApi.unlink(ORG, booked.id, done.version, 'srv_botox')
    expect(undone).toMatchObject({ completeness: 'basic', serviceId: 'srv_botox' })
    expect(undone.patientId).toBeUndefined()
  })
})

describe('respuesta perdida', () => {
  it('repetir la edición de una ficha que ya se guardó no da error', async () => {
    const data = { firstName: 'María', lastName: 'Fernández', phone: '50123456', email: 'maria@ejemplo.test' }
    await loseNextResponse()
    expect((await failure(patientsApi.update(ORG, 'pat_001', 1, data))).code).toBe('network')
    expect(await patientsApi.update(ORG, 'pat_001', 1, data)).toMatchObject({ version: 2, email: 'maria@ejemplo.test' })
    expect((await failure(patientsApi.update(ORG, 'pat_001', 1, { ...data, email: '' }))).code).toBe('version_mismatch')
  })

  it('una clave repetida con otro contenido se rechaza en vez de descartar lo nuevo', async () => {
    const date = await emptyMonday()
    await agendaApi.create(ORG, input(date, '09:00'), 'k1')
    expect((await failure(agendaApi.create(ORG, input(date, '11:00'), 'k1'))).code).toBe('validation')
  })
})

describe('acceso clínico con los módulos unidos', () => {
  it('vincular a una paciente da acceso a su historia y deshacer lo quita', async () => {
    const patient = await patientsApi.create(ORG, { firstName: 'Zulma' }, { idempotencyKey: 'p1' })
    expect((await failure(clinicalApi.record(ORG, patient.id))).code).toBe('permission_denied')
    const booked = await agendaApi.create(ORG, input(await emptyMonday(), '09:00'), 'k1')
    const done = await reconciliationApi.complete(ORG, booked.id, { version: 1, patientId: patient.id })
    expect((await clinicalApi.record(ORG, patient.id)).encounters).toEqual([])
    await reconciliationApi.unlink(ORG, booked.id, done.version)
    expect((await failure(clinicalApi.record(ORG, patient.id))).code).toBe('permission_denied')
  })

  it.each(['owner', 'receptionist', 'platform'] as const)('%s no lee historias ni por pedido directo', async (account) => {
    authToken.set(tokenOf(DEMO_USERS[account]))
    expect((await failure(clinicalApi.record(ORG, 'pat_001'))).code).toBe('permission_denied')
    expect((await failure(clinicalApi.grantAccess(ORG, 'pat_001', 'Quiero ver', 'g1'))).code).toBe('permission_denied')
  })

  it('una segunda institución no ve ni modifica nada de la primera', async () => {
    const other = 'org_otra'
    await db.organizations.add({ ...CORVERA, id: other, slug: 'otra' })
    await db.users.add({ id: 'user_otra', name: 'Otra médica' })
    await db.professionals.add({ id: 'pro_otra', organizationId: other, userId: 'user_otra', name: 'Otra médica', workingHours: [] })
    await db.memberships.add({ userId: 'user_otra', organizationId: other, roles: ['OWNER', 'DOCTOR'], professionalId: 'pro_otra' })
    authToken.set(tokenOf('user_otra'))

    const range = dayRange(today(tz), tz, 14)
    expect((await patientsApi.list(other, { q: 'María' })).total).toBe(0)
    expect(await agendaApi.list(other, range)).toEqual([])
    expect(await reconciliationApi.week(other, range)).toEqual({ appointments: [], events: [] })
    const appointment = (await db.appointments.toArray()).find((a) => a.attention === 'scheduled' && !a.patientId)!
    const attempts = [
      () => patientsApi.get(other, 'pat_001'),
      () => clinicalApi.record(other, 'pat_001'),
      () => agendaApi.update(other, appointment.id, { version: 1, administrativeNote: 'x' }),
      () => reconciliationApi.complete(other, appointment.id, { version: 1, patientId: 'pat_001' }),
      () => reconciliationApi.googleEvent(other, appointment.id),
    ]
    for (const attempt of attempts) expect((await failure(attempt())).code).toBe('not_found')
    expect((await failure(patientsApi.list(ORG, {}))).code).toBe('permission_denied')
  })
})

describe('seña', () => {
  it('se anota al reservar o después, sin confirmar la asistencia, y se puede corregir', async () => {
    const date = await emptyMonday()
    const paid = await agendaApi.create(ORG, input(date, '09:00', { deposit: 'received' }), 'k1')
    expect(paid).toMatchObject({ deposit: 'received', confirmation: 'not_requested' })
    expect(paid.depositRecordedAt).toBeDefined()
    const unpaid = await agendaApi.create(ORG, input(date, '10:00'), 'k2')
    expect(unpaid.deposit).toBe('pending')
    const marked = await agendaApi.update(ORG, unpaid.id, { version: 1, deposit: 'received' })
    expect(marked).toMatchObject({ deposit: 'received', confirmation: 'not_requested' })
    const undone = await agendaApi.update(ORG, unpaid.id, { version: 2, deposit: 'pending' })
    expect(undone.deposit).toBe('pending')
    expect(undone.depositRecordedAt).toBeUndefined()
  })

  it('el monto es opcional, solo va con la seña y se borra al quitarla', async () => {
    const date = await emptyMonday()
    const loose = input(date, '09:00', { depositAmountCents: 15_000 })
    expect((await failure(agendaApi.create(ORG, loose, 'k1'))).code).toBe('validation')
    const booked = await agendaApi.create(ORG, { ...loose, deposit: 'received' }, 'k2')
    expect(booked.depositAmountCents).toBe(15_000)
    const changed = await agendaApi.update(ORG, booked.id, { version: 1, depositAmountCents: 20_000 })
    expect(changed).toMatchObject({ depositAmountCents: 20_000, depositRecordedAt: booked.depositRecordedAt })
    const removed = await agendaApi.update(ORG, booked.id, { version: 2, deposit: 'pending' })
    expect(removed.depositAmountCents).toBeUndefined()
    const error = await failure(agendaApi.update(ORG, booked.id, { version: 3, depositAmountCents: 5_000 }))
    expect(error.code).toBe('validation')
  })

  it('sigue a la reserva al mover, corregir la paciente o cancelar', async () => {
    const date = await emptyMonday()
    const booked = await agendaApi.create(ORG, input(date, '09:00', { patientId: 'pat_001', deposit: 'received' }), 'k1')
    const { start, end } = input(date, '11:00')
    await agendaApi.update(ORG, booked.id, { version: 1, start, end })
    await agendaApi.update(ORG, booked.id, { version: 2, patientId: 'pat_002' })
    const cancelled = await agendaApi.update(ORG, booked.id, { version: 3, attention: 'cancelled' })
    expect(cancelled).toMatchObject({ deposit: 'received', depositRecordedAt: booked.depositRecordedAt })
  })
})
