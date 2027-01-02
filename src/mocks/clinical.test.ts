import { beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '@/core/auth/types'
import { ApiError, authToken, request } from '@/core/http/client'
import { clinicalApi } from '@/modules/clinical/service'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { STORY_PATIENT_ID } from './seed/clinical'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const signIn = async (userId: string) => {
  const result = await request<{ token: string; session: Session }>('/session', { method: 'POST', body: { userId } })
  authToken.set(result.token)
}
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const record = (patientId = STORY_PATIENT_ID) => clinicalApi.record(ORG, patientId)
const add = (key: string, baseRevision = 3, title = 'Peeling') =>
  clinicalApi.changePlan(ORG, STORY_PATIENT_ID, { baseRevision, change: { type: 'add', status: 'discussed', title } }, key)

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  await signIn(DEMO_USERS.patricia)
})

describe('datos clínicos de ejemplo', () => {
  it('la historia distingue lo conversado, lo acordado y lo realizado', async () => {
    const { encounters, planRevisions, initialSummary } = await record()
    expect(encounters.map((e) => e.procedures.map((p) => p.name))).toEqual([['Relleno de labios'], ['Toxina botulínica'], []])
    expect(planRevisions.at(-1)!.steps.map((s) => s.status)).toEqual(['done', 'done', 'agreed', 'discussed'])
    expect(initialSummary?.source).toBe('Relato de la paciente')
  })

  it('toda visita y todo paso realizado apuntan a la misma paciente', async () => {
    const appointments = new Map((await db.appointments.toArray()).map((a) => [a.id, a]))
    const encounters = new Map((await db.encounters.toArray()).map((e) => [e.id, e]))
    for (const e of encounters.values()) {
      expect(appointments.get(e.appointmentId!)).toMatchObject({ patientId: e.patientId, attention: 'attended' })
    }
    for (const plan of await db.planRevisions.toArray()) {
      for (const step of plan.steps) {
        if (step.status === 'done') expect(encounters.get(step.encounterId!)?.patientId).toBe(plan.patientId)
        else expect(step.encounterId).toBeUndefined()
      }
    }
  })
})

describe('acceso a la historia', () => {
  it.each([
    ['recepción', DEMO_USERS.receptionist],
    ['titular sin rol médico', DEMO_USERS.owner],
    ['plataforma', DEMO_USERS.platform],
  ])('%s no puede leer ni escribir', async (_name, userId) => {
    await signIn(userId)
    const grant = clinicalApi.grantAccess(ORG, STORY_PATIENT_ID, 'Quiero ver', 'g1')
    for (const attempt of [record(), add('k1'), grant]) {
      const error = await failure(attempt)
      expect(error.code).toBe('permission_denied')
      expect(error.details).toBeUndefined()
    }
    expect(await db.accessGrants.count()).toBe(0)
  })

  it('otra médica necesita relación asistencial, y habilitarse deja el motivo', async () => {
    await db.professionals.add({ id: 'pro_otra', organizationId: ORG, userId: 'user_otra', name: 'Otra', workingHours: [] })
    await db.users.add({ id: 'user_otra', name: 'Otra' })
    await db.memberships.add({ userId: 'user_otra', organizationId: ORG, roles: ['DOCTOR'], professionalId: 'pro_otra' })
    await signIn('user_otra')
    expect((await failure(record())).details).toEqual({ reason: 'no_care_relationship' })
    expect((await failure(add('k1'))).code).toBe('permission_denied')
    await clinicalApi.grantAccess(ORG, STORY_PATIENT_ID, 'Consulta sin turno', 'g1')
    expect((await record()).encounters).toHaveLength(3)
    expect(await db.accessGrants.toArray()).toMatchObject([{ reason: 'Consulta sin turno', grantedBy: 'user_otra' }])
  })

  it('una paciente de otra institución no existe', async () => {
    await db.patients.update(STORY_PATIENT_ID, { organizationId: 'org_otra' })
    expect((await failure(record())).code).toBe('not_found')
  })
})

describe('plan', () => {
  it('cada cambio agrega una revisión con autora y conserva las anteriores', async () => {
    const before = (await record()).planRevisions
    await add('k1')
    const after = (await record()).planRevisions
    expect(after.slice(0, 3)).toEqual(before)
    expect(after[3]).toMatchObject({ revision: 4, authorName: 'Patricia' })
  })

  it('acordar un paso no crea turnos', async () => {
    const count = await db.appointments.count()
    await clinicalApi.changePlan(ORG, STORY_PATIENT_ID, {
      baseRevision: 3, change: { type: 'set_status', stepId: 'paso_bio', status: 'agreed' },
    }, 'k1')
    expect(await db.appointments.count()).toBe(count)
  })

  it('no marca realizado con una visita de otra paciente', async () => {
    const foreign = (await db.encounters.toArray()).find((e) => e.patientId !== STORY_PATIENT_ID && e.procedures.length)!
    const error = await failure(clinicalApi.changePlan(ORG, STORY_PATIENT_ID, {
      baseRevision: 3, change: { type: 'complete', stepId: 'paso_bio', encounterId: foreign.id },
    }, 'k1'))
    expect(error.code).toBe('validation')
  })

  it('no pisa un cambio ajeno', async () => {
    await add('k1')
    expect((await failure(add('k2', 3, 'Otra cosa'))).code).toBe('version_mismatch')
  })

  it('reintentar tras perder la respuesta no duplica', async () => {
    await request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })
    expect((await failure(add('k1'))).code).toBe('network')
    await add('k1', 4)
    expect((await record()).planRevisions).toHaveLength(4)
  })
})

describe('resumen inicial', () => {
  const patientId = 'pat_009'
  const input = { text: 'Láser previo', asOf: '2025-03-01', source: 'Ficha en papel' }
  beforeEach(() => clinicalApi.grantAccess(ORG, patientId, 'Consulta sin turno', 'g1'))

  it('exige procedencia y una fecha que no sea futura', async () => {
    expect((await failure(clinicalApi.addInitialSummary(ORG, patientId, { ...input, source: ' ' }, 's1'))).code).toBe('validation')
    expect((await failure(clinicalApi.addInitialSummary(ORG, patientId, { ...input, asOf: '2999-01-01' }, 's1'))).code).toBe('validation')
  })

  it('se guarda una sola vez', async () => {
    await clinicalApi.addInitialSummary(ORG, patientId, input, 's1')
    expect((await record(patientId)).initialSummary).toMatchObject({ ...input, authorName: 'Patricia' })
    expect((await failure(clinicalApi.addInitialSummary(ORG, patientId, input, 's2'))).code).toBe('validation')
  })
})
