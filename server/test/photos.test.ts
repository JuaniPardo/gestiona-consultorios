import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  addPatient, admin, appWithoutStorage, as, createOrganization, jpeg, newKey, openLink, storage, takePhoto, upload, visit,
  type Client, type Member, type TestOrganization,
} from './harness'

let org: TestOrganization
let titular: Member
let medica: Client

beforeAll(async () => {
  org = await createOrganization('Fotos')
  titular = await org.member('titular', ['OWNER', 'DOCTOR'])
  medica = as(org, titular)
})

const patientWithVisit = async () => {
  const { id: patientId } = await addPatient(org, titular.token, { firstName: `María ${newKey().slice(0, 6)}` })
  await medica.post(`/patients/${patientId}/access-grants`, { reason: 'x' })
  return { patientId, encounterId: (await visit(medica, patientId)).id }
}
const save = (linkId: string, patientId: string, encounterId: string, uploadId: string, key = newKey()) =>
  medica.post(`/capture-links/${linkId}/photos`, { patientId, encounterId, zone: 'lips', view: 'front', uploadId }, key)
const bytesOf = async (url: string) => Buffer.from(await (await fetch(url)).arrayBuffer())

describe('archivos', () => {
  it('el original queda intacto y la miniatura sale liviana, los dos con direcciones que vencen', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const original = await jpeg()
    const { foto } = await takePhoto(medica, patientId, encounterId, original)
    const path = `/patients/${patientId}/photos/${foto.id}`

    const signed = (await medica.get(`${path}/original`)).body
    expect(new URL(signed.url).searchParams.get('X-Amz-Expires')).toBe('60')
    expect(Date.parse(signed.expiresAt) - Date.now()).toBeLessThanOrEqual(60_000)
    const response = await fetch(signed.url)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(Buffer.from(await response.arrayBuffer()).equals(original)).toBe(true)

    const thumbnail = await bytesOf((await medica.get(`${path}/thumbnail`)).body.url)
    const meta = await sharp(thumbnail).metadata()
    expect([meta.width, meta.exif]).toEqual([480, undefined])
  })

  it('sin firma, con la firma de otra foto, para escribir o vencida, el almacenamiento no responde', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const { foto } = await takePhoto(medica, patientId, encounterId)
    const signed = new URL((await medica.get(`/patients/${patientId}/photos/${foto.id}/thumbnail`)).body.url)
    const status = async (url: URL | string, init?: RequestInit) => (await fetch(url, init)).status
    expect(await status(signed)).toBe(200)
    expect(await status(`${signed.origin}${signed.pathname}`)).toBeGreaterThanOrEqual(400)
    const other = new URL(signed)
    other.pathname = other.pathname.replace('miniatura', 'original')
    expect(await status(other)).toBe(403)
    expect(await status(signed, { method: 'PUT', body: 'x' })).toBe(403)
    const short = await storage.sign('GET', `${org.id}/${patientId}/${foto.id}/original`, 1)
    await new Promise((resolve) => setTimeout(resolve, 2500))
    expect(await status(short.url)).toBe(403)
  })

  it('lo que no es una foto no se guarda, aunque diga que lo es', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const link = await openLink(medica, patientId, encounterId)
    for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), Buffer.from('hola'), (await jpeg()).subarray(0, 300)]) {
      expect((await save(link.id, patientId, encounterId, await upload(medica, link.id, bytes))).status).toBe(422)
    }
    expect((await save(link.id, patientId, encounterId, await upload(medica, link.id, Buffer.alloc(21 * 1024 * 1024)))).body.message).toMatch(/pesada/)
    expect((await save(link.id, patientId, encounterId, randomUUID())).body.message).toMatch(/no terminó de llegar/)
    expect((await medica.get(`/patients/${patientId}/photos`)).body.photos).toEqual([])
  })

  it('sin almacenamiento configurado lo dice, y el resto de la galería funciona', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const { foto } = await takePhoto(medica, patientId, encounterId)
    const get = (path: string) =>
      appWithoutStorage.request(`/api/v1${org.path(`/patients/${patientId}/photos${path}`)}`, { headers: { Authorization: `Bearer ${titular.token}` } })
    expect((await get('')).status).toBe(200)
    expect((await get(`/${foto.id}/original`)).status).toBe(503)
  })
})

describe('captura desde el celular', () => {
  it('exige confirmar, no se usa vencida ni reemplazada, y no acepta otra paciente', async () => {
    const a = await patientWithVisit()
    const b = await patientWithVisit()
    const create = async ({ patientId, encounterId }: typeof a) =>
      (await medica.post(`/patients/${patientId}/encounters/${encounterId}/capture-links`)).body
    const reason = async (id: string) => (await medica.post(`/capture-links/${id}/uploads`)).body.details?.reason
    const link = await create(a)
    expect(await reason(link.id)).toBe('link_unconfirmed')
    await medica.post(`/capture-links/${link.id}/confirm`)
    const uploadId = await upload(medica, link.id, await jpeg())
    expect((await save(link.id, b.patientId, b.encounterId, uploadId)).status).toBe(422)

    await admin.query("UPDATE clinical.capture_links SET expires_at = now() - interval '1 second' WHERE id = $1", [link.id])
    expect(await reason(link.id)).toBe('link_expired')
    expect((await save(link.id, a.patientId, a.encounterId, uploadId)).body.details.reason).toBe('link_expired')
    await medica.post(`/capture-links/${link.id}/confirm`)
    await create(b)
    expect((await save(link.id, a.patientId, a.encounterId, uploadId)).body.details.reason).toBe('link_replaced')
    expect((await medica.post(`/capture-links/${link.id}/confirm`)).body.details.reason).toBe('link_replaced')
  })

  it('una foto de la galería queda con el día en que se sacó, nunca futuro', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const link = await openLink(medica, patientId, encounterId)
    const uploadId = await upload(medica, link.id, await jpeg())
    const choose = (takenOn: string) =>
      medica.post(`/capture-links/${link.id}/photos`, { patientId, encounterId, zone: 'lips', view: 'front', uploadId, takenOn })
    for (const day of ['2999-01-01', '2026-13-01', '']) expect((await choose(day)).status).toBe(422)
    const { status, body } = await choose('2026-10-05')
    expect(status).toBe(201)
    expect(body.takenAt).toBe('2026-10-05T16:00:00.000Z')
    const { rows } = await admin.query("SELECT changes FROM audit_events WHERE action = 'photos.create' AND resource_id = $1", [body.id])
    expect(rows[0].changes).toEqual({ source: 'gallery', takenOn: '2026-10-05' })
  })

  it('reintentar no duplica la foto, y una vinculación no lee lo que subió otra', async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const first = await openLink(medica, patientId, encounterId)
    const uploadId = await upload(medica, first.id, await jpeg())
    const key = newKey()
    const saved = await Promise.all([1, 2].map(() => save(first.id, patientId, encounterId, uploadId, key)))
    expect(saved.map((r) => r.status)).toEqual([201, 201])
    expect(saved[0]!.body.id).toBe(saved[1]!.body.id)
    const second = await openLink(medica, patientId, encounterId)
    expect((await save(second.id, patientId, encounterId, uploadId)).status).toBe(422)
    expect((await medica.get(`/capture-links/${second.id}`)).body.photos).toHaveLength(1)
  })

  it('una consulta con fotos no se descarta', async () => {
    const { patientId } = await patientWithVisit()
    const draft = (await medica.post(`/patients/${patientId}/encounters`, {})).body
    await takePhoto(medica, patientId, draft.id)
    expect((await medica.delete(`/patients/${patientId}/encounters/${draft.id}`)).status).toBe(422)
  })
})

describe('autorizaciones y copias', () => {
  const setup = async () => {
    const { patientId, encounterId } = await patientWithVisit()
    const { foto } = await takePhoto(medica, patientId, encounterId)
    const base = `/patients/${patientId}`
    return {
      patientId, encounterId, foto, base,
      decide: (decision: string, scope: object = { kind: 'all' }, extra = {}) =>
        medica.post(`${base}/image-decisions`, { use: 'teaching', decision, scope, evidence: 'Firmada', ...extra }),
      copy: (use = 'teaching', photoId = foto.id) => medica.post(`${base}/photos/${photoId}/copies`, { use }),
    }
  }

  it('sin autorización vigente para esa finalidad no sale nada', async () => {
    const { copy, decide } = await setup()
    expect((await copy()).body.details).toEqual({ reason: 'image_use_not_authorized', state: 'unrecorded' })
    expect((await decide('revoked')).status).toBe(422)
    await decide('granted')
    expect((await copy('social_media')).body.details.state).toBe('unrecorded')
    expect((await copy()).status).toBe(201)
  })

  it('la copia sale sin lugar ni datos del celular, y deja de entregarse al revocar', async () => {
    const { copy, decide, base, foto } = await setup()
    await decide('granted')
    const { body } = await copy()
    const path = `${base}/photo-copies/${body.id}/image`
    const meta = await sharp(await bytesOf((await medica.get(path)).body.url)).metadata()
    expect([meta.width, meta.exif]).toEqual([800, undefined])
    await decide('revoked')
    expect((await medica.get(path)).body.details.state).toBe('revoked')
    expect((await copy()).status).toBe(403)
    // El original sigue siendo parte de la historia.
    expect((await medica.get(`${base}/photos/${foto.id}/original`)).status).toBe(200)
  })

  it('«todas» incluye las próximas, y una decisión guardada sin ellas no', async () => {
    const { patientId, encounterId, copy, decide, foto } = await setup()
    const all = await decide('granted')
    expect(all.body.scope).toEqual({ kind: 'all', includesFuture: true })
    const later = (await takePhoto(medica, patientId, encounterId)).foto
    expect((await copy('teaching', later.id)).status).toBe(201)
    await admin.query(
      `INSERT INTO clinical.image_use_decisions (organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by, recorded_at)
       VALUES ($1, $2, 'social_media', 'granted', 'all', false, 'x', $3, $4)`,
      [org.id, patientId, titular.userId, foto.takenAt.replace('Z', '999Z')],
    )
    expect((await copy('social_media', foto.id)).status).toBe(201)
    expect((await copy('social_media', later.id)).body.details.state).toBe('unrecorded')
  })

  it('una foto anulada no se entrega más, ni su copia', async () => {
    const { base, foto, decide, copy } = await setup()
    await decide('granted', { kind: 'photos', photoIds: [foto.id] })
    const copied = (await copy()).body
    for (let i = 0; i < 2; i++) expect((await medica.post(`${base}/photos/${foto.id}/void`, { reason: 'Era de otra paciente' })).status).toBe(204)
    for (const path of [`photos/${foto.id}/original`, `photos/${foto.id}/thumbnail`, `photo-copies/${copied.id}/image`]) {
      expect((await medica.get(`${base}/${path}`)).status).toBe(404)
    }
    const gallery = (await medica.get(`${base}/photos`)).body
    expect([gallery.photos.length, gallery.voidedPhotos[0].voided.reason]).toEqual([0, 'Era de otra paciente'])
  })

  it('no se autoriza sobre fotos ni visitas de otra paciente', async () => {
    const mine = await setup()
    const other = await setup()
    expect((await mine.decide('granted', { kind: 'photos', photoIds: [other.foto.id] })).status).toBe(404)
    expect((await mine.decide('granted', { kind: 'encounter', encounterId: other.encounterId })).status).toBe(404)
    expect((await medica.get(`${mine.base}/photos/${other.foto.id}/original`)).status).toBe(404)
    expect((await mine.decide('granted', { kind: 'all' }, { expiresOn: '2020-01-01' })).status).toBe(422)
  })
})
