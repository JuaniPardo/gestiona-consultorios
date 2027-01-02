import { Hono } from 'hono'
import { copySchema, decisionSchema, savePhotoSchema, voidSchema } from '@/modules/photos/schemas'
import type { ImageDecision } from '@/modules/photos/types'
import { lockPatient } from '../clinical'
import { createOnce, forOrganization, parseBody, type Ctx, type Deps, type Env } from '../http'
import {
  confirmLink, copyPhoto, createUpload, findLink, getLink, getPhoto, getVisit, insertDecision, insertLink, loadDecisions, loadPhotoRecord,
  savePhoto, sessionOf, signCopy, signPhoto, voidPhoto,
} from '../photos'
import { forPatient } from './clinical'

export function photoRoutes(deps: Deps) {
  const { storage } = deps
  const org = forOrganization(deps)
  const patient = forPatient(deps)
  const routes = new Hono<Env>()
  const base = '/patients/:patientId'
  const param = (c: Ctx, name: string) => c.req.param(name) ?? ''

  routes.get(`${base}/photos`, patient('clinical_photos.read', (access) => loadPhotoRecord(access)))

  // Las imágenes no pasan por acá: se entrega una dirección que vence en un minuto.
  for (const size of ['original', 'thumbnail'] as const) {
    routes.get(`${base}/photos/:photoId/${size}`, patient('clinical_photos.read', (access, c) =>
      signPhoto(access, storage, param(c, 'photoId'), size)))
  }

  // No se borra: queda quién la anuló y por qué, y la imagen deja de entregarse.
  routes.post(`${base}/photos/:photoId/void`, patient('clinical_photos.write', async (access, c) =>
    voidPhoto(access, param(c, 'photoId'), (await parseBody(c, voidSchema)).reason)))

  routes.post(`${base}/image-decisions`, patient('image_consents.manage', async (access, c): Promise<ImageDecision> => {
    const input = await parseBody(c, decisionSchema)
    await lockPatient(access)
    const id = await createOnce(access, c, () => insertDecision(access, input))
    const { authorName: _name, ...decision } = (await loadDecisions(access)).find((d) => d.id === id)!
    return decision
  }, 201))

  routes.post(`${base}/photos/:photoId/copies`, patient('clinical_photos.read', async (access, c) => {
    const { use } = await parseBody(c, copySchema)
    return copyPhoto(access, storage, param(c, 'photoId'), use, (build) => createOnce(access, c, build))
  }, 201))

  routes.get(`${base}/photo-copies/:copyId/image`, patient('clinical_photos.read', (access, c) =>
    signCopy(access, storage, param(c, 'copyId'))))

  // ---- Captura desde el celular
  routes.post(`${base}/encounters/:encounterId/capture-links`, patient('clinical_photos.write', async (access, c) => {
    const visit = await getVisit(access, param(c, 'encounterId'))
    return getLink(access, await createOnce(access, c, () => insertLink(access, visit.id)))
  }, 201))

  routes.get('/capture-links/:linkId', org('clinical_photos.write', async (access, c) =>
    sessionOf(await findLink(access, param(c, 'linkId')))))

  routes.post('/capture-links/:linkId/confirm', org('clinical_photos.write', async (access, c) =>
    confirmLink(await findLink(access, param(c, 'linkId'), true))))

  routes.post('/capture-links/:linkId/uploads', org('clinical_photos.write', async (access, c) =>
    createUpload(await findLink(access, param(c, 'linkId')), storage), 201))

  routes.post('/capture-links/:linkId/photos', org('clinical_photos.write', async (access, c) => {
    const input = await parseBody(c, savePhotoSchema)
    const link = await findLink(access, param(c, 'linkId'), true)
    return getPhoto(link, await createOnce(access, c, () => savePhoto(link, storage, input)))
  }, 201))

  return routes
}
