import { beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '@/core/auth/types'
import { ApiError, authToken, request } from '@/core/http/client'
import { addDays, toInstant, today } from '@/core/time'
import { agendaApi } from '@/modules/agenda/service'
import { emptyContent } from '@/modules/clinical/domain/encounter'
import type { CloseEncounterInput } from '@/modules/clinical/schemas'
import { clinicalApi } from '@/modules/clinical/service'
import type { EncounterDraft, EncounterDraftContent } from '@/modules/clinical/types'
import { followUpsApi } from '@/modules/followups/service'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { STORY_PATIENT_ID as PATIENT } from './seed/clinical'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const TODAY = today(CORVERA.timezone)
const signIn = async (userId: string) => {
  const result = await request<{ token: string; session: Session }>('/session', { method: 'POST', body: { userId } })
  authToken.set(result.token)
}
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const loseNextAnswer = () => request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })

const peeling: EncounterDraftContent = {
  ...emptyContent(), reason: 'Manchas',
  procedures: [{ id: 'p', name: 'Peeling', zoneOptions: [], zones: ['Rostro'], products: [], reviewed: true }],
}
const write = async (content = peeling): Promise<EncounterDraft> => {
  const draft = await clinicalApi.startEncounter(ORG, PATIENT)
  return clinicalApi.saveDraft(ORG, PATIENT, draft.id, { version: draft.version, content })
}
const close = (draft: EncounterDraft, outcome: CloseEncounterInput['outcome'], extra: Partial<CloseEncounterInput> = {}) =>
  clinicalApi.closeEncounter(ORG, PATIENT, draft.id, { version: draft.version, outcome, ...extra })
const followUp = (responsibleUserId: string = DEMO_USERS.patricia): CloseEncounterInput['outcome'] => ({
  type: 'follow_up', kind: 'control', reason: 'Ver manchas', reviewOn: addDays(TODAY, 30), responsibleUserId,
})
const record = () => clinicalApi.record(ORG, PATIENT)
const newSlot = { start: toInstant(addDays(TODAY, 90), '05:00', CORVERA.timezone), end: toInstant(addDays(TODAY, 90), '05:30', CORVERA.timezone) }
const mine = async () => (await followUpsApi.list(ORG)).filter((f) => f.patientId === PATIENT)

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  await signIn(DEMO_USERS.patricia)
})

describe('borrador', () => {
  it('empezar dos veces abre la misma consulta, y cerrada conserva el id', async () => {
    const first = await clinicalApi.startEncounter(ORG, PATIENT)
    expect((await clinicalApi.startEncounter(ORG, PATIENT)).id).toBe(first.id)
    const saved = await write()
    await close(saved, { type: 'on_demand' })
    const { encounters, openEncounters } = await record()
    expect(encounters[0]).toMatchObject({ id: first.id, reason: 'Manchas', outcome: { type: 'on_demand' } })
    expect(openEncounters).toEqual([])
  })

  it('no pisa lo escrito en otra ventana', async () => {
    const draft = await write()
    const error = await failure(clinicalApi.saveDraft(ORG, PATIENT, draft.id, { version: 1, content: { ...peeling, reason: 'Otra' } }))
    expect(error.code).toBe('version_mismatch')
  })

  it('descartar devuelve el turno a como estaba', async () => {
    const start = new Date(Date.now() - 60_000).toISOString()
    await db.appointments.where('[organizationId+patientId]').equals([ORG, PATIENT]).modify({ attention: 'attended' })
    const base = (await db.appointments.toArray())[0]!
    await db.appointments.add({ ...base, id: 'apt_hoy', patientId: PATIENT, start, end: start, attention: 'waiting' })
    const draft = await clinicalApi.startEncounter(ORG, PATIENT, 'apt_hoy')
    expect((await db.appointments.get('apt_hoy'))!.attention).toBe('in_consultation')
    await clinicalApi.discardEncounter(ORG, PATIENT, draft.id)
    expect((await db.appointments.get('apt_hoy'))!.attention).toBe('waiting')
    expect((await record()).openEncounters).toEqual([])
  })

  it.each([DEMO_USERS.receptionist, DEMO_USERS.owner])('%s no puede abrir ni ver consultas', async (userId) => {
    const draft = await write()
    await signIn(userId)
    for (const attempt of [
      () => clinicalApi.startEncounter(ORG, PATIENT), () => clinicalApi.openEncounters(ORG), () => clinicalApi.templates(ORG),
      () => close(draft, { type: 'on_demand' }),
    ]) expect((await failure(attempt())).code).toBe('permission_denied')
  })
})

describe('cerrar con una decisión', () => {
  it('no cierra incompleta ni deja nada a medias', async () => {
    const draft = await write({ ...peeling, reason: '' })
    const error = await failure(close(draft, followUp()))
    expect(error.details).toEqual({ fields: { reason: 'Escribí el motivo' } })
    expect(await mine()).toEqual([])
    expect((await record()).openEncounters).toHaveLength(1)
  })

  it('a demanda no crea ningún pendiente', async () => {
    await close(await write(), { type: 'on_demand', note: 'Vuelve si quiere' })
    expect(await mine()).toEqual([])
  })

  it('dejar seguimiento crea un pendiente sin ocupar la agenda, una sola vez aunque se corte', async () => {
    const before = await db.appointments.count()
    const draft = await write()
    await loseNextAnswer()
    expect((await failure(close(draft, followUp()))).code).toBe('network')
    await close(draft, followUp())
    expect(await mine()).toHaveLength(1)
    expect(await db.appointments.count()).toBe(before)
  })

  it('agendar crea un turno vinculado; si el horario se ocupó, la consulta sigue abierta', async () => {
    const outcome = { type: 'scheduled', appointment: { ...newSlot, acceptWarnings: true } } as const
    const draft = await write()
    await close(draft, outcome)
    const [pending] = await mine()
    expect(pending).toMatchObject({ status: 'scheduled', appointmentStart: newSlot.start, interrupted: false })

    const other = await write()
    expect((await failure(close(other, outcome))).code).toBe('slot_taken')
    expect((await record()).openEncounters).toHaveLength(1)
    expect(await mine()).toHaveLength(1)
  })

  it('marca como realizado solo el paso elegido, en esta visita', async () => {
    const draft = await write()
    await close(draft, { type: 'on_demand' }, { completedStepIds: ['paso_bio'] })
    const last = (await record()).planRevisions.at(-1)!
    expect(last).toMatchObject({ revision: 4, encounterId: draft.id })
    expect(last.steps.find((s) => s.id === 'paso_bio')).toMatchObject({ status: 'done', encounterId: draft.id })
    expect(last.steps.find((s) => s.id === 'paso_refuerzo')!.status).toBe('agreed')
  })
})

describe('enmiendas', () => {
  const amend = (id: string, content: EncounterDraftContent, key = 'k', baseNumber = 0) =>
    clinicalApi.amendEncounter(ORG, PATIENT, id, { baseNumber, content, reason: 'Faltó una zona' }, key)

  it('corrige sin tocar el original y con motivo', async () => {
    const draft = await write()
    await close(draft, { type: 'on_demand' })
    const original = await db.encounters.get(draft.id)
    await amend(draft.id, { ...peeling, evaluation: 'Nueva' })
    expect(await db.encounters.get(draft.id)).toEqual(original)
    const view = (await record()).encounters[0]!
    expect(view).toMatchObject({ evaluation: 'Nueva', original: { reason: 'Manchas' }, amendments: [{ authorName: 'Patricia', reason: 'Faltó una zona' }] })
    expect((await failure(amend(draft.id, peeling, 'otra'))).code).toBe('version_mismatch')
    expect((await failure(amend(draft.id, { ...peeling, evaluation: 'Nueva' }, 'igual', 1))).message).toMatch(/no cambiaste nada/)
  })

  it('no deja un paso realizado apuntando a una visita sin procedimiento', async () => {
    const visit = (await record()).encounters[0]!
    const error = await failure(amend(visit.id, { ...emptyContent(), reason: 'Solo conversamos' }))
    expect(error.message).toMatch(/paso realizado/)
  })
})

describe('retomar', () => {
  it('recepción ve lo delegado sin el motivo clínico, y nada de lo demás', async () => {
    await close(await write(), followUp())
    await close(await write(), followUp(DEMO_USERS.receptionist))
    await signIn(DEMO_USERS.receptionist)
    const [delegated, ...rest] = await mine()
    expect(rest).toEqual([])
    expect(delegated).not.toHaveProperty('reason')
    expect(JSON.stringify(await followUpsApi.list(ORG))).not.toMatch(/Ver manchas|toxina|labios/i)
  })

  it('agendar desde el pendiente lo vincula, cancelar lo devuelve y atender lo resuelve', async () => {
    await close(await write(), followUp())
    const [open] = await mine()
    const input = { ...newSlot, professionalId: 'pro_patricia', patientId: PATIENT, followUpId: open!.id, acceptWarnings: true }
    await loseNextAnswer()
    await failure(agendaApi.create(ORG, input, 'reserva'))
    const appointment = await agendaApi.create(ORG, input, 'reserva')
    expect((await mine())[0]).toMatchObject({ status: 'scheduled', appointmentId: appointment.id })
    expect((await failure(agendaApi.create(ORG, input, 'otra'))).message).toMatch(/ya no está pendiente/)

    await agendaApi.update(ORG, appointment.id, { version: appointment.version, attention: 'cancelled' })
    const [dropped] = await mine()
    expect(dropped!.interrupted).toBe(true)
    await followUpsApi.act(ORG, dropped!.id, { action: 'reschedule', version: dropped!.version, reviewOn: addDays(TODAY, 5) })
    const [again] = await mine()
    expect(again).toMatchObject({ status: 'open', interrupted: false, reviewOn: addDays(TODAY, 5) })

    await close(await write(), { type: 'on_demand' }, { resolvedFollowUpIds: [again!.id] })
    expect(await mine()).toEqual([])
  })

  it('no vincula un pendiente con un turno de otra paciente', async () => {
    await close(await write(), followUp())
    const [open] = await mine()
    const input = { ...newSlot, professionalId: 'pro_patricia', patientId: 'pat_002', followUpId: open!.id, acceptWarnings: true }
    expect((await failure(agendaApi.create(ORG, input, 'k'))).message).toMatch(/otra paciente/)
  })
})

it('retirar una alerta la oculta pero conserva el registro', async () => {
  await clinicalApi.addAlert(ORG, PATIENT, 'Nueva', 'k')
  const alert = (await record()).alerts.find((a) => a.text === 'Nueva')!
  await clinicalApi.retireAlert(ORG, PATIENT, alert.id)
  expect((await record()).alerts.some((a) => a.id === alert.id)).toBe(false)
  expect(await db.clinicalAlerts.get(alert.id)).toMatchObject({ retiredBy: DEMO_USERS.patricia })
})

it('cambiar una plantilla no toca las visitas', async () => {
  const [template] = await clinicalApi.templates(ORG)
  const visits = JSON.stringify(await db.encounters.toArray())
  const { name, products } = template!
  await clinicalApi.updateTemplate(ORG, template!.id, template!.version, { name, products, zones: ['Otra'] })
  expect((await clinicalApi.templates(ORG)).find((t) => t.id === template!.id)!.zones).toEqual(['Otra'])
  expect(JSON.stringify(await db.encounters.toArray())).toBe(visits)
})
