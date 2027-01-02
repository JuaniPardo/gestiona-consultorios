import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, authToken, request } from '@/core/http/client'
import { clinicalApi } from '@/modules/clinical/service'
import { photosApi } from '@/modules/photos/service'
import type { DecisionInput } from '@/modules/photos/schemas'
import { db } from './db'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { STORY_PATIENT_ID as MARIA } from './seed/clinical'
import { CORVERA } from './seed/corvera'

const ORG = CORVERA.id
const PHOTO = 'foto_3_4'
const signIn = (userId: string) => authToken.set(`demo:${userId}`)
const failure = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const decide = (input: Partial<DecisionInput>, key: string) =>
  photosApi.decide(ORG, MARIA, { use: 'teaching', decision: 'granted', scope: { kind: 'all' }, evidence: 'Papel', ...input }, key)
const visitsOf = async (patientId: string) => (await photosApi.record(ORG, patientId)).visits
const anotherPatient = async () =>
  (await db.encounters.toArray()).find((e) => e.patientId !== MARIA && e.professionalId === 'pro_patricia')!

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  signIn(DEMO_USERS.patricia)
})

describe('quién accede', () => {
  it.each([
    ['recepción', DEMO_USERS.receptionist],
    ['titular sin rol médico', DEMO_USERS.owner],
    ['plataforma', DEMO_USERS.platform],
  ])('%s no llega a nada, tampoco con el enlace directo', async (_name, userId) => {
    const [visit] = await visitsOf(MARIA)
    const link = await photosApi.createLink(ORG, MARIA, visit!.id, 'l1')
    const copy = await photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c1')
    signIn(userId)
    for (const attempt of [
      () => photosApi.record(ORG, MARIA),
      () => photosApi.file(ORG, MARIA, PHOTO, 'original'),
      () => photosApi.file(ORG, MARIA, PHOTO, 'thumbnail'),
      () => photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c2'),
      () => photosApi.copyImage(ORG, MARIA, copy.id),
      () => photosApi.capture(ORG, link.id),
      () => photosApi.confirm(ORG, link.id),
      () => photosApi.createLink(ORG, MARIA, visit!.id, 'l2'),
      () => decide({}, 'd1'),
      () => photosApi.void(ORG, MARIA, PHOTO, 'Error'),
    ]) {
      expect((await failure(attempt())).code).toBe('permission_denied')
    }
  })

  it('sin sesión no se entrega ninguna imagen', async () => {
    authToken.clear()
    expect((await failure(photosApi.file(ORG, MARIA, PHOTO, 'thumbnail'))).code).toBe('unauthenticated')
  })

  it('una foto pedida dentro de otra paciente no existe', async () => {
    const { patientId } = await anotherPatient()
    expect((await failure(photosApi.file(ORG, patientId, PHOTO, 'original'))).code).toBe('not_found')
    expect((await failure(photosApi.copy(ORG, patientId, PHOTO, 'teaching', 'c1'))).code).toBe('not_found')
  })

  it('otra médica sin relación asistencial no ve las fotos', async () => {
    await db.professionals.add({ id: 'pro_otra', organizationId: ORG, userId: 'user_otra', name: 'Otra', workingHours: [] })
    await db.users.add({ id: 'user_otra', name: 'Otra' })
    await db.memberships.add({ userId: 'user_otra', organizationId: ORG, roles: ['DOCTOR'], professionalId: 'pro_otra' })
    signIn('user_otra')
    expect((await failure(photosApi.file(ORG, MARIA, PHOTO, 'original'))).details).toEqual({ reason: 'no_care_relationship' })
  })

  it('la médica recibe la imagen, y la lista no la incluye', async () => {
    const blob = await photosApi.file(ORG, MARIA, PHOTO, 'original')
    expect(blob.type).toBe('image/svg+xml')
    expect(blob.size).toBeGreaterThan(500)
    expect(JSON.stringify(await photosApi.record(ORG, MARIA))).not.toContain('<svg')
  })
})

describe('usos fuera de la historia', () => {
  it('prueba negativa: con permiso docente y rechazo de redes, redes queda bloqueado', async () => {
    await photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c1')
    const error = await failure(photosApi.copy(ORG, MARIA, PHOTO, 'social_media', 'c2'))
    expect(error.code).toBe('permission_denied')
    expect(error.details).toEqual({ reason: 'image_use_not_authorized', state: 'rejected' })
    expect((await db.photoCopies.toArray()).map((c) => c.use)).toEqual(['teaching'])
  })

  it('sin decisión registrada tampoco se entrega', async () => {
    expect((await failure(photosApi.copy(ORG, MARIA, PHOTO, 'show_to_patients', 'c1'))).details).toMatchObject({ state: 'unrecorded' })
  })

  it('revocar corta copias nuevas, reintentos y copias ya pedidas, y conserva el historial', async () => {
    const copy = await photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c1')
    await decide({ decision: 'revoked' }, 'd1')
    expect((await failure(photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c1'))).details).toMatchObject({ state: 'revoked' })
    expect((await failure(photosApi.copyImage(ORG, MARIA, copy.id))).details).toMatchObject({ state: 'revoked' })
    const { decisions, copies } = await photosApi.record(ORG, MARIA)
    expect(decisions.filter((d) => d.use === 'teaching').map((d) => d.decision)).toEqual(['granted', 'revoked'])
    expect(copies).toHaveLength(1)
  })

  it('no acepta alcances de otra paciente, revocar sin permiso previo ni fechas pasadas', async () => {
    const foreign = await anotherPatient()
    expect((await failure(decide({ scope: { kind: 'encounter', encounterId: foreign.id } }, 'd1'))).code).toBe('not_found')
    expect((await failure(decide({ scope: { kind: 'photos', photoIds: ['foto_x'] } }, 'd2'))).code).toBe('not_found')
    expect((await failure(decide({ use: 'social_media', decision: 'revoked' }, 'd3'))).code).toBe('validation')
    expect((await failure(decide({ expiresOn: '2020-01-01' }, 'd4'))).code).toBe('validation')
  })
})

describe('captura desde el celular', () => {
  const shoot = (linkId: string, encounterId: string, key: string, patientId = MARIA) =>
    photosApi.upload(ORG, linkId, { patientId, encounterId, zone: 'lips', view: 'front', variant: 1 }, key)
  const start = async () => {
    const [visit] = await visitsOf(MARIA)
    return { visit: visit!, link: await photosApi.createLink(ORG, MARIA, visit!.id, 'l1') }
  }

  it('la foto queda en la visita vinculada, una sola vez aunque se corte la conexión', async () => {
    const { visit, link } = await start()
    await photosApi.confirm(ORG, link.id)
    await request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })
    expect((await failure(shoot(link.id, visit.id, 'f1'))).code).toBe('network')
    const photo = await shoot(link.id, visit.id, 'f1')
    expect(photo).toMatchObject({ patientId: MARIA, encounterId: visit.id, organizationId: ORG })
    expect(await db.photos.where('encounterId').equals(visit.id).count()).toBe(5)
    expect(await db.photoFiles.get(photo.id)).toBeDefined()
  })

  it('no guarda sin confirmar, ni si lo que muestra el celular es otra paciente o visita', async () => {
    const { visit, link } = await start()
    expect((await failure(shoot(link.id, visit.id, 'f1'))).details).toEqual({ reason: 'link_unconfirmed' })
    await photosApi.confirm(ORG, link.id)
    const foreign = await anotherPatient()
    expect((await failure(shoot(link.id, foreign.id, 'f2', foreign.patientId))).code).toBe('validation')
    expect(await db.photos.count()).toBe(12)
  })

  it('caducada exige confirmar de nuevo', async () => {
    const { visit, link } = await start()
    await photosApi.confirm(ORG, link.id)
    await db.captureLinks.update(link.id, { expiresAt: '2020-01-01T00:00:00.000Z' })
    expect((await failure(shoot(link.id, visit.id, 'f1'))).details).toEqual({ reason: 'link_expired' })
    await photosApi.confirm(ORG, link.id)
    await shoot(link.id, visit.id, 'f1')
  })

  it('abrir otra visita corta la anterior', async () => {
    const { visit, link } = await start()
    await photosApi.confirm(ORG, link.id)
    const foreign = await anotherPatient()
    const next = await photosApi.createLink(ORG, foreign.patientId, foreign.id, 'l2')
    expect((await failure(shoot(link.id, visit.id, 'f1'))).details).toEqual({ reason: 'link_replaced' })
    expect((await failure(photosApi.confirm(ORG, link.id))).details).toEqual({ reason: 'link_replaced' })
    expect((await photosApi.capture(ORG, link.id)).link.replacedBy).toBe(next.id)
  })

  it('no vincula la visita de otra paciente', async () => {
    const foreign = await anotherPatient()
    expect((await failure(photosApi.createLink(ORG, MARIA, foreign.id, 'l1'))).code).toBe('not_found')
  })

  it('en una consulta abierta la foto conserva su visita al cerrarla, y ya no se puede descartar', async () => {
    const draft = await clinicalApi.startEncounter(ORG, MARIA)
    expect((await visitsOf(MARIA))[0]).toMatchObject({ id: draft.id, open: true })
    const link = await photosApi.createLink(ORG, MARIA, draft.id, 'l1')
    await photosApi.confirm(ORG, link.id)
    await shoot(link.id, draft.id, 'f1')
    expect((await failure(clinicalApi.discardEncounter(ORG, MARIA, draft.id))).code).toBe('validation')
    const saved = await clinicalApi.saveDraft(ORG, MARIA, draft.id, { version: 1, content: { ...draft.content, reason: 'Control' } })
    await clinicalApi.closeEncounter(ORG, MARIA, draft.id, {
      version: saved.version, outcome: { type: 'on_demand' }, completedStepIds: [], resolvedFollowUpIds: [],
    })
    const { visits, photos } = await photosApi.record(ORG, MARIA)
    expect(visits[0]).toMatchObject({ id: draft.id, open: false, reason: 'Control' })
    expect(photos.filter((p) => p.encounterId === draft.id)).toHaveLength(1)
  })

  it('no guarda en una consulta que se descartó mientras tanto', async () => {
    const draft = await clinicalApi.startEncounter(ORG, MARIA)
    const link = await photosApi.createLink(ORG, MARIA, draft.id, 'l1')
    await photosApi.confirm(ORG, link.id)
    await clinicalApi.discardEncounter(ORG, MARIA, draft.id)
    expect((await failure(shoot(link.id, draft.id, 'f1'))).code).toBe('not_found')
    expect(await db.photos.count()).toBe(12)
  })
})

describe('anular una foto', () => {
  it('deja constancia y corta la imagen, las copias ya pedidas y las nuevas', async () => {
    const copy = await photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c1')
    expect((await failure(photosApi.void(ORG, MARIA, PHOTO, ' '))).code).toBe('validation')
    await photosApi.void(ORG, MARIA, PHOTO, 'Era de otra visita')
    await photosApi.void(ORG, MARIA, PHOTO, 'Era de otra visita')
    for (const attempt of [
      () => photosApi.file(ORG, MARIA, PHOTO, 'original'),
      () => photosApi.file(ORG, MARIA, PHOTO, 'thumbnail'),
      () => photosApi.copyImage(ORG, MARIA, copy.id),
      () => photosApi.copy(ORG, MARIA, PHOTO, 'teaching', 'c2'),
    ]) {
      expect((await failure(attempt())).code).toBe('not_found')
    }
    const { photos, voidedPhotos } = await photosApi.record(ORG, MARIA)
    expect(photos).toHaveLength(11)
    expect(voidedPhotos).toMatchObject([{ id: PHOTO, voided: { reason: 'Era de otra visita', authorName: 'Patricia' } }])
    expect(await db.photoFiles.get(PHOTO)).toBeDefined()
  })

  it('no anula la foto de otra paciente', async () => {
    const { patientId } = await anotherPatient()
    expect((await failure(photosApi.void(ORG, patientId, PHOTO, 'Error'))).code).toBe('not_found')
  })
})
