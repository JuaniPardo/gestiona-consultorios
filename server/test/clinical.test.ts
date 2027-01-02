import { beforeAll, describe, expect, it } from 'vitest'
import { addPatient, admin, as, at, content, createOrganization, newKey, visit, type Client, type Member, type TestOrganization } from './harness'

let org: TestOrganization
let titular: Member
let colega: Member
let recepcion: Member
let medica: Client
let otra: Client
let mostrador: Client
let servicio: string

beforeAll(async () => {
  org = await createOrganization('Historia')
  titular = await org.member('titular', ['OWNER', 'DOCTOR'])
  colega = await org.member('colega', ['DOCTOR'])
  recepcion = await org.member('recepcion', ['RECEPTIONIST'])
  ;[medica, otra, mostrador] = [as(org, titular), as(org, colega), as(org, recepcion)]
  servicio = await org.service('Control')
})

/** Paciente que la titular ya puede atender. */
const patient = async (firstName = 'María') => {
  const { id } = await addPatient(org, titular.token, { firstName: `${firstName} ${newKey().slice(0, 6)}` })
  await medica.post(`/patients/${id}/access-grants`, { reason: 'Llegó sin turno' })
  return id
}
const record = async (id: string, client = medica) => (await client.get(`/patients/${id}/clinical-record`)).body
let todayCount = 0
/** Turno de hoy, sin pasar por las reglas de reserva. Uno por minuto, para que no se pisen. */
const todayAppointment = async (patientId: string) =>
  (await admin.query(
    `INSERT INTO appointments (organization_id, professional_id, patient_id, starts_at, ends_at, original_text, attention)
     SELECT $1, $2, $3, t, t + interval '1 minute', 'x', 'waiting'
     FROM (SELECT date_trunc('day', now() AT TIME ZONE 'America/La_Paz') AT TIME ZONE 'America/La_Paz' + $4 * interval '1 minute' AS t) s
     RETURNING id`,
    [org.id, titular.professionalId, patientId, todayCount++],
  )).rows[0].id as string
const attention = async (id: string) => (await admin.query('SELECT attention FROM appointments WHERE id = $1', [id])).rows[0].attention

describe('acceso a la historia', () => {
  it('lo da un turno propio vigente, y se corta si ese turno se cancela', async () => {
    const { id } = await addPatient(org, titular.token, { firstName: 'Con turno' })
    const path = `/patients/${id}/clinical-record`
    expect((await medica.get(path)).body.details).toEqual({ reason: 'no_care_relationship' })
    const booked = (await mostrador.post('/appointments', {
      professionalId: titular.professionalId, patientId: id, start: at('10:00'), end: at('10:30'),
    })).body
    expect((await medica.get(path)).status).toBe(200)
    expect((await otra.get(path)).status).toBe(403)
    await mostrador.patch(`/appointments/${booked.id}`, { version: 1, attention: 'cancelled' })
    expect((await medica.get(path)).status).toBe(403)
  })

  it('sin turno, queda quién se habilitó y por qué; cada lectura se registra una vez por hora', async () => {
    const id = await patient()
    await record(id)
    await record(id)
    const grants = await admin.query('SELECT reason, granted_by FROM clinical.access_grants WHERE patient_id = $1', [id])
    expect(grants.rows).toEqual([{ reason: 'Llegó sin turno', granted_by: titular.userId }])
    const events = await admin.query('SELECT action, actor_user_id FROM audit_events WHERE resource_id = $1 ORDER BY id', [id])
    expect(events.rows.map((r) => r.action)).toEqual(['patients.create', 'clinical.access.grant', 'clinical.record.read'])
  })

  it('la auditoría no copia nada de lo escrito en la historia', async () => {
    const id = await patient()
    await visit(medica, id)
    await medica.post(`/patients/${id}/alerts`, { text: 'Alerta secreta' })
    const { rows } = await admin.query('SELECT changes::text FROM audit_events WHERE organization_id = $1', [org.id])
    const text = rows.map((r) => r.changes).join()
    for (const secret of ['Alerta secreta', 'Líneas en la frente', 'Producto (ejemplo)', 'Llegó sin turno']) expect(text).not.toContain(secret)
  })
})

describe('resumen, alertas y plan', () => {
  it('guarda un solo resumen anterior, con fecha y procedencia', async () => {
    const id = await patient()
    const body = { text: 'Toxina hace dos años', asOf: '2026-01-01', source: 'Relato' }
    const key = newKey()
    expect((await medica.post(`/patients/${id}/initial-summary`, body, key)).status).toBe(204)
    expect((await medica.post(`/patients/${id}/initial-summary`, body, key)).status).toBe(204)
    expect((await medica.post(`/patients/${id}/initial-summary`, body)).status).toBe(422)
    expect((await medica.post(`/patients/${id}/initial-summary`, { ...body, asOf: '2099-01-01' })).status).toBe(422)
    expect((await record(id)).initialSummary).toMatchObject({ ...body, authorName: 'titular' })
  })

  it('una alerta retirada sale de la ficha, pero queda quién la retiró', async () => {
    const id = await patient()
    await medica.post(`/patients/${id}/alerts`, { text: 'Toma anticoagulantes' })
    const [alert] = (await record(id)).alerts
    expect(alert.text).toBe('Toma anticoagulantes')
    for (let i = 0; i < 2; i++) expect((await medica.delete(`/patients/${id}/alerts/${alert.id}`)).status).toBe(204)
    expect((await record(id)).alerts).toEqual([])
    const { rows } = await admin.query('SELECT retired_by FROM clinical.clinical_alerts WHERE id = $1', [alert.id])
    expect(rows[0].retired_by).toBe(titular.userId)
  })

  it('cada cambio del plan es una revisión nueva, y dos ventanas no se pisan', async () => {
    const id = await patient()
    const path = `/patients/${id}/plan-revisions`
    const add = (title: string, baseRevision: number) => ({ baseRevision, change: { type: 'add', status: 'agreed', title } })
    const key = newKey()
    const first = await medica.post(path, add('Toxina', 0), key)
    expect(first.body).toMatchObject({ revision: 1, steps: [{ title: 'Toxina', status: 'agreed' }] })
    // Reintento, aunque la pantalla ya conozca la revisión nueva.
    expect((await medica.post(path, add('Toxina', 1), key)).body.id).toBe(first.body.id)
    const both = await Promise.all([medica.post(path, add('A', 1)), medica.post(path, add('B', 1))])
    expect(both.map((r) => r.status).sort()).toEqual([201, 412])
    expect((await record(id)).planRevisions.map((r: { revision: number }) => r.revision)).toEqual([1, 2])
    const stepId = first.body.steps[0].id
    const invented = await medica.post(path, { baseRevision: 2, change: { type: 'complete', stepId, encounterId: newKey() } })
    expect(invented.status).toBe(422)
  })
})

describe('consulta', () => {
  it('empezar dos veces a la vez retoma la misma y pone el turno en consulta', async () => {
    const id = await patient()
    const appointmentId = await todayAppointment(id)
    const starts = await Promise.all([1, 2].map(() => medica.post(`/patients/${id}/encounters`, {})))
    expect(starts.map((r) => r.status)).toEqual([201, 201])
    expect(starts[0]!.body.id).toBe(starts[1]!.body.id)
    expect(starts[0]!.body).toMatchObject({ appointmentId, previousAttention: 'waiting' })
    expect(await attention(appointmentId)).toBe('in_consultation')
    expect((await medica.get('/open-encounters')).body.map((e: { id: string }) => e.id)).toContain(starts[0]!.body.id)

    expect((await medica.delete(`/patients/${id}/encounters/${starts[0]!.body.id}`)).status).toBe(204)
    expect((await medica.delete(`/patients/${id}/encounters/${starts[0]!.body.id}`)).status).toBe(204)
    expect(await attention(appointmentId)).toBe('waiting')
    expect((await record(id)).openEncounters).toEqual([])
  })

  it('el borrador no se pisa desde otra ventana, y una colega lo ve pero no lo escribe', async () => {
    const id = await patient()
    const base = `/patients/${id}/encounters`
    const draft = (await medica.post(base, {})).body
    expect((await medica.put(`${base}/${draft.id}`, { version: 1, content: content({ reason: 'Uno' }) })).body.version).toBe(2)
    // Repetir lo mismo no cambia nada, aunque la versión sea vieja.
    expect((await medica.put(`${base}/${draft.id}`, { version: 1, content: content({ reason: 'Uno' }) })).body.version).toBe(2)
    const clash = await medica.put(`${base}/${draft.id}`, { version: 1, content: content({ reason: 'Dos' }) })
    expect([clash.status, clash.body.details.current.content.reason]).toEqual([412, 'Uno'])

    await otra.post(`/patients/${id}/access-grants`, { reason: 'Interconsulta' })
    expect((await record(id, otra)).openEncounters[0]).toMatchObject({ id: draft.id, professionalName: 'titular' })
    for (const reply of [
      await otra.put(`${base}/${draft.id}`, { version: 2, content: content({ reason: 'Ajeno' }) }),
      await otra.delete(`${base}/${draft.id}`),
      await otra.post(`${base}/${draft.id}/close`, { version: 2, outcome: { type: 'on_demand' } }),
    ]) expect(reply.status).toBe(403)
  })

  it('cerrar guarda visita, plan, turno atendido y próximo turno juntos, o nada', async () => {
    const id = await patient()
    const base = `/patients/${id}/encounters`
    const appointmentId = await todayAppointment(id)
    const plan = (await medica.post(`/patients/${id}/plan-revisions`, { baseRevision: 0, change: { type: 'add', status: 'agreed', title: 'Toxina' } })).body
    const draft = (await medica.post(base, {})).body
    const closing = (version: number, start = '11:00', end = '11:30') => ({
      version, completedStepIds: [plan.steps[0].id],
      outcome: { type: 'scheduled', appointment: { start: at(start), end: at(end), serviceId: servicio } },
    })
    const incomplete = await medica.post(`${base}/${draft.id}/close`, closing(1))
    expect([incomplete.status, incomplete.body.details.fields.reason]).toEqual([422, 'Escribí el motivo'])
    await medica.put(`${base}/${draft.id}`, { version: 1, content: content() })

    await medica.post('/appointments', { professionalId: titular.professionalId, originalText: 'Ocupado', start: at('11:00'), end: at('11:30') })
    expect((await medica.post(`${base}/${draft.id}/close`, closing(2))).body.code).toBe('slot_taken')
    expect((await record(id)).planRevisions).toHaveLength(1)
    expect(await attention(appointmentId)).toBe('in_consultation')

    const closed = await medica.post(`${base}/${draft.id}/close`, closing(2, '12:00', '12:30'))
    expect(closed.body).toMatchObject({ id: draft.id, appointmentId, outcome: { type: 'scheduled' } })
    expect(closed.body.procedures[0].products[0]).toMatchObject({ amount: 12.5 })
    expect((await medica.post(`${base}/${draft.id}/close`, closing(2, '12:00', '12:30'))).body).toEqual(closed.body)
    const after = await record(id)
    expect(after.planRevisions.at(-1).steps[0]).toMatchObject({ status: 'done', encounterId: draft.id })
    expect(after.followUps).toMatchObject([{ kind: 'next_visit', reason: 'Control', status: 'scheduled', appointmentStart: at('12:00') }])
    expect(await attention(appointmentId)).toBe('attended')
    // Cerrada no se descarta ni se sigue escribiendo.
    expect((await medica.delete(`${base}/${draft.id}`)).status).toBe(404)
    expect((await medica.put(`${base}/${draft.id}`, { version: 2, content: content() })).status).toBe(404)
  })

  it('una enmienda conserva el original y el motivo, y dos a la vez no se pisan', async () => {
    const id = await patient()
    const { id: encounterId } = await visit(medica, id)
    const path = `/patients/${id}/encounters/${encounterId}/amendments`
    const amend = (reason: string, baseNumber = 0) => ({ baseNumber, reason: 'Me equivoqué', content: content({ reason }) })
    expect((await medica.post(path, amend('Líneas en la frente'))).status).toBe(422)
    const both = await Promise.all([medica.post(path, amend('A')), medica.post(path, amend('B'))])
    expect(both.map((r) => r.status).sort()).toEqual([201, 412])
    const [view] = (await record(id)).encounters
    expect(view.original.reason).toBe('Líneas en la frente')
    expect(view.amendments).toMatchObject([{ number: 1, reason: 'Me equivoqué', authorName: 'titular' }])
    expect(view.reason).toBe(view.amendments[0].content.reason)
  })
})

describe('plantillas', () => {
  it('se crean, corrigen y quitan', async () => {
    const input = { name: 'Peeling', zones: ['Rostro'], products: [{ name: 'Ácido', unit: 'ml' }], serviceId: servicio }
    const { body } = await medica.post('/procedure-templates', input)
    const path = `/procedure-templates/${body.id}`
    expect((await medica.put(path, { ...input, name: 'Peeling suave', version: 1 })).body).toMatchObject({ name: 'Peeling suave', version: 2 })
    expect((await medica.put(path, { ...input, version: 1 })).status).toBe(412)
    expect((await medica.post('/procedure-templates', { ...input, serviceId: newKey() })).status).toBe(422)
    expect((await medica.delete(path)).status).toBe(204)
    expect((await medica.get('/procedure-templates')).body).toEqual([])
  })
})

describe('pendientes', () => {
  const followUp = (responsibleUserId: string, reason = 'Motivo clínico') => ({
    outcome: { type: 'follow_up', kind: 'control', reason, reviewOn: '2030-03-01', responsibleUserId },
  })
  const find = async (client: Client, id: string) =>
    (await client.get('/follow-ups')).body.find((f: { id: string }) => f.id === id)

  it('recepción ve lo delegado sin el motivo, y nada de lo que queda en la médica', async () => {
    const id = await patient()
    const own = (await visit(medica, id, followUp(titular.userId))).outcome.followUpId!
    const delegated = (await visit(medica, id, followUp(recepcion.userId))).outcome.followUpId!
    expect(await find(mostrador, own)).toBeUndefined()
    const seen = await find(mostrador, delegated)
    expect(seen.patient.id).toBe(id)
    expect('reason' in seen).toBe(false)
    expect((await find(medica, delegated)).reason).toBe('Motivo clínico')
    expect((await mostrador.patch(`/follow-ups/${own}`, { action: 'resolve', version: 1 })).status).toBe(404)
    // Otra médica, sin relación con la paciente: la tarea delegada sin motivo, y la propia de la titular no.
    expect('reason' in (await find(otra, delegated))).toBe(false)
    expect(await find(otra, own)).toBeUndefined()
  })

  it('se agenda desde el pendiente; si el turno se cancela, vuelve a aparecer', async () => {
    const id = await patient()
    const followUpId = (await visit(medica, id, followUp(recepcion.userId))).outcome.followUpId!
    const booking = { professionalId: titular.professionalId, patientId: id, start: at('13:00'), end: at('13:30'), followUpId }
    const other = await patient('Otra')
    expect((await mostrador.post('/appointments', { ...booking, patientId: other })).status).toBe(422)
    const key = newKey()
    const booked = await mostrador.post('/appointments', booking, key)
    expect((await mostrador.post('/appointments', booking, key)).body.id).toBe(booked.body.id)
    expect(await find(mostrador, followUpId)).toMatchObject({ status: 'scheduled', interrupted: false, appointmentStart: at('13:00') })
    expect((await mostrador.post('/appointments', { ...booking, start: at('14:00'), end: at('14:30') })).status).toBe(422)

    await mostrador.patch(`/appointments/${booked.body.id}`, { version: 1, attention: 'cancelled' })
    const dropped = await find(mostrador, followUpId)
    expect(dropped.interrupted).toBe(true)
    const moved = await mostrador.patch(`/follow-ups/${followUpId}`, { action: 'reschedule', version: dropped.version, reviewOn: '2030-04-01' })
    expect(moved.body).toMatchObject({ status: 'open', reviewOn: '2030-04-01' })
    expect((await mostrador.patch(`/follow-ups/${followUpId}`, { action: 'resolve', version: 1 })).status).toBe(412)
    expect((await mostrador.patch(`/follow-ups/${followUpId}`, { action: 'resolve', version: moved.body.version })).body.status).toBe('resolved')
    expect(await find(mostrador, followUpId)).toBeUndefined()
  })

  it('la visita siguiente cumple lo agendado para ese turno', async () => {
    const id = await patient()
    const followUpId = (await visit(medica, id, followUp(titular.userId))).outcome.followUpId!
    const appointmentId = await todayAppointment(id)
    await admin.query("UPDATE follow_ups SET status = 'scheduled', appointment_id = $2 WHERE id = $1", [followUpId, appointmentId])
    await visit(medica, id)
    expect((await record(id)).followUps).toMatchObject([{ id: followUpId, status: 'resolved' }])
  })

  it('solo se encarga a alguien activo del consultorio', async () => {
    const exTeam = await org.member('se_fue', ['RECEPTIONIST'])
    await admin.query("UPDATE memberships SET status = 'suspended' WHERE id = $1", [exTeam.membershipId])
    const names = (await mostrador.get('/follow-up-assignees')).body.map((a: { name: string }) => a.name)
    expect(names).toEqual(['colega', 'recepcion', 'titular'])
    await expect(visit(medica, await patient(), followUp(exTeam.userId))).rejects.toThrow(/del consultorio/)
  })
})
