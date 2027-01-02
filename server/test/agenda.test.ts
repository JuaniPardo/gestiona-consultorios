import { beforeEach, describe, expect, it } from 'vitest'
import type { AppointmentView } from '@/modules/agenda/types'
import { addPatient, admin, at, call, createOrganization, newKey, type Member, type TestOrganization } from './harness'

let org: TestOrganization
let medica: Member
let recepcion: Member

beforeEach(async () => {
  org = await createOrganization('Corvera')
  medica = await org.member('medica', ['OWNER', 'DOCTOR'])
  recepcion = await org.member('recepcion', ['RECEPTIONIST'])
})

const body = (from: string, to: string, extra = {}) => ({
  professionalId: medica.professionalId, start: at(from), end: at(to), originalText: 'María Botox', ...extra,
})
const book = (from: string, to: string, extra = {}, key = newKey(), who = medica) =>
  call('POST', org.path('/appointments'), { token: who.token, key, body: body(from, to, extra) })
const patch = (id: string, change: object, who = medica) =>
  call('PATCH', org.path(`/appointments/${id}`), { token: who.token, body: change })
const active = async () =>
  (await admin.query("SELECT id FROM appointments WHERE organization_id = $1 AND attention <> 'cancelled'", [org.id])).rowCount

describe('doble reserva', () => {
  it('doce pedidos simultáneos por el mismo horario dejan un solo turno', async () => {
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) => book('10:00', '11:00', { originalText: `Reserva ${i}` }, newKey(), i % 2 ? medica : recepcion)),
    )
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1)
    const rejected = replies.filter((r) => r.status === 409)
    expect(rejected).toHaveLength(11)
    for (const { body: problem } of rejected) {
      expect(problem.code).toBe('slot_taken')
      expect(problem.details.alternatives.length).toBeGreaterThan(0)
      expect(problem.details.alternatives.some((s: { start: string }) => s.start === at('10:00'))).toBe(false)
    }
    expect(await active()).toBe(1)
  })

  it('tampoco entran superposiciones parciales simultáneas', async () => {
    const replies = await Promise.all([book('10:00', '11:00'), book('10:30', '11:30'), book('09:30', '10:30'), book('10:15', '10:45')])
    const saved = replies.filter((r) => r.status === 201).map((r) => r.body as AppointmentView)
    for (const a of saved) for (const b of saved) if (a.id !== b.id) expect(a.start >= b.end || b.start >= a.end).toBe(true)
    expect(replies.every((r) => r.status === 201 || r.body.code === 'slot_taken')).toBe(true)
  })

  it('mover dos turnos a la vez al mismo horario deja pasar uno', async () => {
    const [a, b] = [(await book('09:00', '09:30')).body, (await book('10:00', '10:30')).body]
    const target = { start: at('14:00'), end: at('14:30') }
    const replies = await Promise.all([patch(a.id, { version: 1, ...target }), patch(b.id, { version: 1, ...target })])
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409])
  })

  it('aceptar advertencias no fuerza un horario ocupado', async () => {
    await book('10:00', '11:00')
    expect((await book('10:00', '11:00', { acceptWarnings: true })).body.code).toBe('slot_taken')
  })

  it('un bloqueo ocupa igual que un turno', async () => {
    await admin.query(
      "INSERT INTO appointments (organization_id, kind, professional_id, starts_at, ends_at) VALUES ($1, 'block', $2, $3, $4)",
      [org.id, medica.professionalId, at('12:00'), at('13:00')],
    )
    expect((await book('12:30', '13:00')).body.code).toBe('slot_taken')
    const list = await call('GET', org.path(`/appointments?from=${at('00:00')}&to=${at('23:00')}`), { token: medica.token })
    expect(list.body).toEqual([])
  })

  it('contiguos, de otra profesional o sobre uno cancelado sí entran', async () => {
    const otra = await org.member('otra', ['DOCTOR'])
    const first = await book('10:00', '11:00')
    expect((await book('11:00', '11:30')).status).toBe(201)
    expect((await book('10:00', '11:00', { professionalId: otra.professionalId })).status).toBe(201)
    await patch(first.body.id, { version: 1, attention: 'cancelled' })
    expect((await book('10:00', '11:00')).status).toBe(201)
    expect((await patch(first.body.id, { version: 2, attention: 'scheduled' })).body.code).toBe('slot_taken')
  })
})

describe('reintentos', () => {
  it('la misma clave repetida, incluso a la vez, guarda un solo turno', async () => {
    const key = newKey()
    const replies = await Promise.all(Array.from({ length: 6 }, () => book('10:00', '11:00', {}, key)))
    expect(new Set(replies.map((r) => r.status))).toEqual(new Set([201]))
    expect(new Set(replies.map((r) => r.body.id)).size).toBe(1)
    expect(await active()).toBe(1)
  })

  it('la misma clave con otros datos se rechaza', async () => {
    const key = newKey()
    await book('10:00', '11:00', {}, key)
    expect((await book('12:00', '13:00', {}, key)).status).toBe(422)
    expect((await call('POST', org.path('/patients'), { token: medica.token, key, body: { firstName: 'Ana' } })).status).toBe(422)
  })

  it('aceptar la advertencia usa la misma clave', async () => {
    const key = newKey()
    const early = await book('07:00', '07:30', {}, key)
    expect(early.body).toMatchObject({ code: 'availability_warning', details: { warnings: [{ kind: 'outside_hours' }] } })
    expect((await book('07:00', '07:30', { acceptWarnings: true }, key)).status).toBe(201)
  })

  it('sin clave no se reserva', async () => {
    expect((await call('POST', org.path('/appointments'), { token: medica.token, body: body('10:00', '11:00') })).status).toBe(422)
  })
})

describe('seña', () => {
  const stored = async (id: string) => (await admin.query('SELECT * FROM appointments WHERE id = $1', [id])).rows[0]

  it('se reserva con seña y monto, y queda quién la anotó', async () => {
    const { body: a } = await book('10:00', '11:00', { deposit: 'received', depositAmountCents: 15_000 }, newKey(), recepcion)
    expect(a).toMatchObject({ deposit: 'received', depositAmountCents: 15_000, confirmation: 'not_requested' })
    expect(a.depositRecordedAt).toBeTruthy()
    expect((await stored(a.id)).deposit_recorded_by).toBe(recepcion.userId)
  })

  it('se puede señar después, sin monto, y corregir', async () => {
    const { body: a } = await book('10:00', '11:00')
    expect(a).toMatchObject({ deposit: 'pending' })
    const paid = await patch(a.id, { version: 1, deposit: 'received' })
    expect(paid.body).toMatchObject({ deposit: 'received', version: 2 })
    const amount = await patch(a.id, { version: 2, depositAmountCents: 10_000 })
    expect(amount.body).toMatchObject({ depositAmountCents: 10_000, depositRecordedAt: paid.body.depositRecordedAt })
    const undone = await patch(a.id, { version: 3, deposit: 'pending' })
    expect(undone.body.deposit).toBe('pending')
    expect(undone.body).not.toHaveProperty('depositAmountCents')
    expect(undone.body).not.toHaveProperty('depositRecordedAt')
    expect((await stored(a.id)).deposit_recorded_by).toBeNull()
  })

  it('no hay monto sin seña', async () => {
    expect((await book('10:00', '11:00', { depositAmountCents: 10_000 })).status).toBe(422)
    const { body: a } = await book('10:00', '11:00')
    expect((await patch(a.id, { version: 1, depositAmountCents: 10_000 })).status).toBe(422)
  })

  it('sigue al turno al moverlo, al corregir la paciente y al cancelarlo', async () => {
    const ana = await addPatient(org, medica.token, { firstName: 'Ana' })
    const eva = await addPatient(org, medica.token, { firstName: 'Eva' })
    const { body: a } = await book('10:00', '11:00', { patientId: ana.id, deposit: 'received', depositAmountCents: 10_000 })
    const kept = { deposit: 'received', depositAmountCents: 10_000, depositRecordedAt: a.depositRecordedAt }
    expect((await patch(a.id, { version: 1, start: at('12:00'), end: at('13:00') })).body).toMatchObject(kept)
    expect((await patch(a.id, { version: 2, patientId: eva.id })).body).toMatchObject(kept)
    expect((await patch(a.id, { version: 3, attention: 'cancelled' })).body).toMatchObject(kept)
  })
})

describe('cambios', () => {
  it('no pisa lo que cambió otra persona, y repetir el propio cambio no es un error', async () => {
    const { body: a } = await book('10:00', '11:00')
    expect((await patch(a.id, { version: 1, administrativeNote: 'Llega tarde' })).body.version).toBe(2)
    expect((await patch(a.id, { version: 1, administrativeNote: 'Llega tarde' })).body.version).toBe(2)
    const clash = await patch(a.id, { version: 1, administrativeNote: 'Otra' }, recepcion)
    expect([clash.status, clash.body.details.current.administrativeNote]).toEqual([412, 'Llega tarde'])
  })

  it('dos cambios simultáneos sobre la misma versión: uno gana y el otro se entera', async () => {
    const { body: a } = await book('10:00', '11:00')
    const replies = await Promise.all([
      patch(a.id, { version: 1, administrativeNote: 'A' }), patch(a.id, { version: 1, administrativeNote: 'B' }, recepcion),
    ])
    expect(replies.map((r) => r.status).sort()).toEqual([200, 412])
  })

  it('mover pide reconfirmar y cambiar la paciente borra la confirmación', async () => {
    const ana = await addPatient(org, medica.token, { firstName: 'Ana' })
    const eva = await addPatient(org, medica.token, { firstName: 'Eva' })
    const { body: a } = await book('10:00', '11:00', { patientId: ana.id })
    await patch(a.id, { version: 1, confirmation: 'confirmed' })
    expect((await patch(a.id, { version: 2, start: at('12:00'), end: at('13:00') })).body.confirmation).toBe('pending')
    expect((await patch(a.id, { version: 3, patientId: eva.id })).body.confirmation).toBe('not_requested')
  })

  it('un turno atendido no cambia de paciente, y uno sin texto no queda sin ella', async () => {
    const ana = await addPatient(org, medica.token, { firstName: 'Ana' })
    const eva = await addPatient(org, medica.token, { firstName: 'Eva' })
    const { body: a } = await book('10:00', '11:00', { patientId: ana.id, originalText: '' })
    expect((await patch(a.id, { version: 1, patientId: null })).status).toBe(422)
    await patch(a.id, { version: 1, attention: 'attended' })
    expect((await patch(a.id, { version: 2, patientId: eva.id })).status).toBe(422)
  })

  it('avisa si la paciente ya tiene turno ese día', async () => {
    const ana = await addPatient(org, medica.token, { firstName: 'Ana' })
    await book('10:00', '11:00', { patientId: ana.id })
    expect((await book('15:00', '15:30', { patientId: ana.id })).body.details.warnings).toMatchObject([{ kind: 'same_patient' }])
  })

  it('cada cambio queda registrado con quién, antes y después, y solo el titular lo lee', async () => {
    const { body: a } = await book('10:00', '11:00')
    await patch(a.id, { version: 1, deposit: 'received', depositAmountCents: 10_000 }, recepcion)
    const { rows } = await admin.query('SELECT actor_user_id, action, changes FROM audit_events WHERE resource_id = $1 ORDER BY id', [a.id])
    expect(rows.map((r) => r.action)).toEqual(['appointments.create', 'appointments.update'])
    expect(rows[1]).toEqual({
      actor_user_id: recepcion.userId, action: 'appointments.update',
      changes: { deposit: ['pending', 'received'], depositAmountCents: [null, 10_000] },
    })
  })
})

describe('completar turnos', () => {
  it('sugiere, completa sin confirmar y se puede deshacer', async () => {
    const botox = await org.service('Toxina botulínica', 30, ['botox'])
    const maria = await addPatient(org, medica.token, { firstName: 'María', lastName: 'Fernández' })
    const { body: a } = await book('10:00', '10:30')
    const week = async () =>
      (await call('GET', org.path(`/reconciliation?from=${at('00:00')}&to=${at('23:00')}`), { token: recepcion.token })).body
    expect((await week()).appointments[0]).toMatchObject({
      completeness: 'basic', suggestion: { patient: { id: maria.id }, serviceId: botox, candidateCount: 1 },
    })
    const path = org.path(`/appointments/${a.id}`)
    const done = await call('POST', `${path}/complete`, { token: recepcion.token, body: { version: 1, patientId: maria.id, serviceId: botox } })
    expect(done.body).toMatchObject({ completeness: 'complete', confirmation: 'not_requested', serviceName: 'Toxina botulínica' })
    const { rows } = await admin.query('SELECT completeness, completed_by FROM appointments WHERE id = $1', [a.id])
    expect(rows[0]).toEqual({ completeness: 'complete', completed_by: recepcion.userId })
    const undone = await call('POST', `${path}/unlink`, { token: recepcion.token, body: { version: 2 } })
    expect(undone.body).toMatchObject({ completeness: 'basic', originalText: 'María Botox', version: 3 })
  })

  it('avisa antes de vincular a alguien que ya tiene turno ese día', async () => {
    const maria = await addPatient(org, medica.token, { firstName: 'María' })
    await book('09:00', '09:30', { patientId: maria.id })
    const { body: a } = await book('10:00', '10:30')
    const complete = (extra = {}) =>
      call('POST', org.path(`/appointments/${a.id}/complete`), { token: medica.token, body: { version: 1, patientId: maria.id, ...extra } })
    expect((await complete()).body.code).toBe('possible_duplicate')
    expect((await complete({ acceptSameDay: true })).body.completeness).toBe('identified')
  })

  it('las abreviaturas se guardan sin tildes ni repetidas', async () => {
    const id = await org.service('Mesoterapia')
    const saved = await call('PATCH', org.path(`/services/${id}`), { token: recepcion.token, body: { aliases: ['Mesó', 'meso', 'MT'] } })
    expect(saved.body.aliases).toEqual(['meso', 'mt'])
  })
})

describe('disponibilidad', () => {
  const free = async (query: string) =>
    (await call('GET', org.path(`/availability?from=2030-01-08&days=1&professionalId=${medica.professionalId}&${query}`), { token: recepcion.token }))

  it('respeta la jornada y lo ya reservado', async () => {
    const { body: a } = await book('09:00', '16:00')
    const starts = async (query: string) => (await free(query)).body.slots.map((s: { start: string }) => s.start)
    expect(await starts('durationMin=60')).toEqual([at('16:00')])
    expect(await starts(`durationMin=60&excludeAppointmentId=${a.id}`)).toHaveLength(15)
  })

  it('rechaza datos sin sentido', async () => {
    for (const query of ['durationMin=0', 'durationMin=abc', 'durationMin=30&dayPart=noche']) expect((await free(query)).status).toBe(422)
    expect((await call('GET', org.path('/appointments?from=ayer&to=hoy'), { token: medica.token })).status).toBe(422)
  })
})
