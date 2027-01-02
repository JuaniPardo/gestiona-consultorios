import { http, HttpResponse } from 'msw'
import { newId } from '@/core/ids'
import { addMinutes, nowInstant, today } from '@/core/time'
import { patientName } from '@/modules/patients/types'
import { decisionFor, stateOf } from '@/modules/photos/domain/consent'
import { CAPTURE_LOOK, paletteOf } from '@/modules/photos/domain/illustration'
import { captureSchema, copySchema, decisionSchema, voidSchema } from '@/modules/photos/schemas'
import type {
  CaptureBlockedDetails,
  CaptureLink,
  CaptureSession,
  ImageDecision,
  ImageUse,
  Photo,
  PhotoCopy,
  PhotoRecord,
  PhotoVisit,
  UseBlockedDetails,
} from '@/modules/photos/types'
import { db } from '../db'
import { fileRow } from '../seed/photos'
import { authorizeClinical, encountersOf } from './clinical'
import { authorize, createOnce, exclusive, HttpProblem, parseBody, respond, respondWrite } from './http'

type Request = Parameters<typeof authorize>[0]
type Params = Record<string, unknown>

const LINK_MINUTES = 10

/** Única lectura de visitas del módulo: las cerradas, ya corregidas, y las abiertas. El id es el mismo antes y después de cerrar. */
async function visitsOf(orgId: string, patientId: string): Promise<PhotoVisit[]> {
  const [closed, drafts] = await Promise.all([
    encountersOf(orgId, patientId),
    db.encounterDrafts.where('[organizationId+patientId]').equals([orgId, patientId]).toArray(),
  ])
  return [
    ...drafts.map(({ id, occurredAt, content }) => ({ id, occurredAt, ...content, open: true })),
    ...closed.map((e) => ({ ...e, open: false })),
  ]
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .map(({ id, occurredAt, reason, procedures, open }) => ({
      id, occurredAt, reason, open, procedures: procedures.map((p) => p.name).filter(Boolean),
    }))
}

async function visitOf(orgId: string, patientId: string, encounterId: string): Promise<PhotoVisit> {
  const visit = (await visitsOf(orgId, patientId)).find((v) => v.id === encounterId)
  if (!visit) throw new HttpProblem('not_found', 'No encontramos esa visita')
  return visit
}

const allPhotosOf = async (orgId: string, patientId: string): Promise<Photo[]> =>
  (await db.photos.where('[organizationId+patientId]').equals([orgId, patientId]).toArray())
    .sort((a, b) => b.takenAt.localeCompare(a.takenAt) || a.id.localeCompare(b.id))

/** Sin las anuladas. */
const photosOf = async (orgId: string, patientId: string): Promise<Photo[]> =>
  (await allPhotosOf(orgId, patientId)).filter((p) => !p.voided)

const decisionsOf = (orgId: string, patientId: string): Promise<ImageDecision[]> =>
  db.imageDecisions.where('[organizationId+patientId]').equals([orgId, patientId]).sortBy('sequence')

/** Una foto ajena, una anulada y una inexistente responden igual. */
async function findPhoto(orgId: string, patientId: string, photoId: unknown): Promise<Photo> {
  const photo = await db.photos.get(String(photoId))
  if (!photo || photo.voided || photo.organizationId !== orgId || photo.patientId !== patientId) {
    throw new HttpProblem('not_found', 'No encontramos esa foto')
  }
  return photo
}

/** Solo la profesional que emitió la vinculación puede usarla, y mientras atienda a la paciente. */
async function findLink(request: Request, params: Params) {
  // Primero el permiso: sin él no se confirma ni que la vinculación exista.
  const { organization, membership } = await authorize(request, params.orgId, 'clinical_photos.write')
  const link = await db.captureLinks.get(String(params.linkId))
  if (!link || link.organizationId !== organization.id || link.professionalId !== membership.professionalId) {
    throw new HttpProblem('not_found', 'No encontramos esa vinculación')
  }
  const access = await authorizeClinical(request, { orgId: params.orgId, patientId: link.patientId }, 'clinical_photos.write')
  return { ...access, link }
}

async function sessionOf(link: CaptureLink): Promise<CaptureSession> {
  const [patient, visit, photos] = await Promise.all([
    db.patients.get(link.patientId),
    visitOf(link.organizationId, link.patientId, link.encounterId),
    photosOf(link.organizationId, link.patientId),
  ])
  return {
    link, visit,
    patientName: patient ? patientName(patient) : '',
    photos: photos.filter((p) => p.encounterId === link.encounterId),
  }
}

function blockCapture(reason: CaptureBlockedDetails['reason'], message: string): never {
  throw new HttpProblem('validation', message, { reason } satisfies CaptureBlockedDetails)
}

const ORG = '*/api/v1/organizations/:orgId'
const PATIENT = `${ORG}/patients/:patientId`

/** Entrega una imagen privada, o el mismo error que cualquier otro recurso. */
async function respondImage(operation: () => Promise<string>) {
  let image = ''
  const checked = await respond(async () => {
    image = await operation()
  })
  if (!checked.ok) return checked
  return new HttpResponse(image, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, no-store' } })
}

async function imageOf(photo: Photo, size: 'original' | 'thumbnail'): Promise<string> {
  const file = await db.photoFiles.get(photo.id)
  if (!file) throw new HttpProblem('not_found', 'No encontramos esa foto')
  return file[size]
}

const fileHandler = (size: 'original' | 'thumbnail') =>
  http.get(`${PATIENT}/photos/:photoId/${size}`, ({ request, params }) =>
    respondImage(async () => {
      const { organization, patientId } = await authorizeClinical(request, params, 'clinical_photos.read')
      return imageOf(await findPhoto(organization.id, patientId, params.photoId), size)
    }),
  )

/** Única puerta de salida: devuelve la autorización vigente o bloquea. */
async function requireUse(orgId: string, tz: string, photo: Photo, use: ImageUse): Promise<ImageDecision> {
  const decision = decisionFor(await decisionsOf(orgId, photo.patientId), photo, use)
  const state = stateOf(decision, today(tz))
  if (!decision || state !== 'granted') {
    const details: UseBlockedDetails = { reason: 'image_use_not_authorized', state }
    throw new HttpProblem('permission_denied', 'La paciente no tiene una autorización vigente para este uso', details)
  }
  return decision
}

export const photoHandlers = [
  http.get(`${PATIENT}/photos`, ({ request, params }) =>
    respond(async (): Promise<PhotoRecord> => {
      const { organization, patientId } = await authorizeClinical(request, params, 'clinical_photos.read')
      const [visits, photos, decisions, copies, users] = await Promise.all([
        visitsOf(organization.id, patientId),
        allPhotosOf(organization.id, patientId),
        decisionsOf(organization.id, patientId),
        db.photoCopies.where('[organizationId+patientId]').equals([organization.id, patientId]).sortBy('createdAt'),
        db.users.toArray(),
      ])
      const name = (id: string) => users.find((u) => u.id === id)?.name ?? 'Sin dato'
      return {
        visits,
        photos: photos.filter((p) => !p.voided).map((p) => ({ ...p, authorName: name(p.takenBy) })),
        voidedPhotos: photos.flatMap(({ voided, ...p }) =>
          voided ? [{ ...p, voided: { at: voided.at, reason: voided.reason, authorName: name(voided.by) } }] : [],
        ),
        decisions: decisions.map((d) => ({ ...d, authorName: name(d.recordedBy) })),
        copies: copies.map((c) => ({ ...c, authorName: name(c.createdBy) })),
      }
    }),
  ),

  fileHandler('original'),
  fileHandler('thumbnail'),

  // No se borra: queda quién la anuló y por qué, y la imagen deja de entregarse.
  http.post(`${PATIENT}/photos/:photoId/void`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, user } = await authorizeClinical(request, params, 'clinical_photos.write')
      const { reason } = await parseBody(request, voidSchema)
      await exclusive(async () => {
        const row = await db.photos.get(String(params.photoId))
        // Reintento de una anulación que ya se guardó.
        if (row?.voided && row.organizationId === organization.id && row.patientId === patientId) return
        const photo = await findPhoto(organization.id, patientId, params.photoId)
        await db.photos.put({ ...photo, voided: { at: nowInstant(), by: user.id, reason } })
      })
    }),
  ),

  // ---- Decisiones y salidas
  http.post(`${PATIENT}/image-decisions`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, user } = await authorizeClinical(request, params, 'image_consents.manage')
      const input = await parseBody(request, decisionSchema)
      const { scope, use, decision, expiresOn } = input
      if (scope.kind === 'encounter') await visitOf(organization.id, patientId, scope.encounterId)
      if (scope.kind === 'photos') {
        for (const photoId of scope.photoIds) await findPhoto(organization.id, patientId, photoId)
      }
      if (expiresOn && decision !== 'granted') throw new HttpProblem('validation', 'Solo una autorización puede vencer')
      if (expiresOn && expiresOn < today(organization.timezone)) {
        throw new HttpProblem('validation', 'Esa fecha ya pasó', { fields: { expiresOn: 'Esa fecha ya pasó' } })
      }
      return exclusive(() =>
        createOnce(organization.id, request, db.imageDecisions, async (): Promise<ImageDecision> => {
          const previous = await decisionsOf(organization.id, patientId)
          if (decision === 'revoked' && !previous.some((d) => d.use === use && d.decision === 'granted')) {
            throw new HttpProblem('validation', 'No hay una autorización para revocar. Registrá un rechazo.')
          }
          return {
            id: newId(), organizationId: organization.id, patientId, ...input,
            sequence: (previous.at(-1)?.sequence ?? 0) + 1, recordedBy: user.id, recordedAt: nowInstant(),
          }
        }),
      )
    }, 201),
  ),

  // La autorización se comprueba acá, en cada intento, también al reintentar.
  http.post(`${PATIENT}/photos/:photoId/copies`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, user } = await authorizeClinical(request, params, 'clinical_photos.read')
      const { use } = await parseBody(request, copySchema)
      const photo = await findPhoto(organization.id, patientId, params.photoId)
      return exclusive(async () => {
        const decision = await requireUse(organization.id, organization.timezone, photo, use)
        return createOnce(organization.id, request, db.photoCopies, async (): Promise<PhotoCopy> => ({
          id: newId(), organizationId: organization.id, patientId, photoId: photo.id, use,
          decisionId: decision.id, createdBy: user.id, createdAt: nowInstant(),
        }))
      })
    }, 201),
  ),

  // Una copia ya pedida tampoco se entrega si el permiso se retiró después.
  http.get(`${PATIENT}/photo-copies/:copyId/image`, ({ request, params }) =>
    respondImage(async () => {
      const { organization, patientId } = await authorizeClinical(request, params, 'clinical_photos.read')
      const copy = await db.photoCopies.get(String(params.copyId))
      if (!copy || copy.organizationId !== organization.id || copy.patientId !== patientId) {
        throw new HttpProblem('not_found', 'No encontramos esa copia')
      }
      const photo = await findPhoto(organization.id, patientId, copy.photoId)
      await requireUse(organization.id, organization.timezone, photo, copy.use)
      return imageOf(photo, 'original')
    }),
  ),

  // ---- Captura desde el celular
  http.post(`${PATIENT}/encounters/:encounterId/capture-links`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, professionalId } = await authorizeClinical(request, params, 'clinical_photos.write')
      const visit = await visitOf(organization.id, patientId, String(params.encounterId))
      return exclusive(async () => {
        const now = nowInstant()
        const link = await createOnce(organization.id, request, db.captureLinks, async (): Promise<CaptureLink> => ({
          id: newId(), organizationId: organization.id, patientId, encounterId: visit.id, professionalId,
          createdAt: now, expiresAt: addMinutes(now, LINK_MINUTES),
        }))
        // Una sola visita vinculada por vez: el celular nunca sigue guardando en la anterior.
        await db.captureLinks
          .where('[organizationId+professionalId]').equals([organization.id, professionalId])
          .filter((other) => other.id !== link.id && !other.replacedBy && other.createdAt <= link.createdAt)
          .modify({ replacedBy: link.id })
        return link
      })
    }, 201),
  ),

  http.get(`${ORG}/capture-links/:linkId`, ({ request, params }) =>
    respond(async () => sessionOf((await findLink(request, params)).link)),
  ),

  // Corroborar paciente y visita en el celular. También renueva una vinculación caducada.
  http.post(`${ORG}/capture-links/:linkId/confirm`, ({ request, params }) =>
    respondWrite(() =>
      exclusive(async () => {
        const { link } = await findLink(request, params)
        if (link.replacedBy) blockCapture('link_replaced', 'Se abrió otra visita después de esta')
        const now = nowInstant()
        const next = { ...link, confirmedAt: now, expiresAt: addMinutes(now, LINK_MINUTES) }
        await db.captureLinks.put(next)
        return sessionOf(next)
      }),
    ),
  ),

  http.post(`${ORG}/capture-links/:linkId/photos`, ({ request, params }) =>
    respondWrite(async () => {
      const input = await parseBody(request, captureSchema)
      return exclusive(async () => {
        const { organization, user, link } = await findLink(request, params)
        return createOnce(organization.id, request, db.photos, async (): Promise<Photo> => {
          if (link.replacedBy) blockCapture('link_replaced', 'Se abrió otra visita después de esta. La foto no se guardó.')
          if (!link.confirmedAt) blockCapture('link_unconfirmed', 'Confirmá la paciente y la visita antes de guardar')
          if (link.expiresAt <= nowInstant()) blockCapture('link_expired', 'La vinculación caducó. Confirmá de nuevo la paciente y la visita.')
          if (input.patientId !== link.patientId || input.encounterId !== link.encounterId) {
            throw new HttpProblem('validation', 'La foto no corresponde a esta visita')
          }
          // La consulta pudo descartarse desde la MacBook.
          await visitOf(organization.id, link.patientId, link.encounterId)
          const photo: Photo = {
            id: newId(), organizationId: organization.id, patientId: link.patientId, encounterId: link.encounterId,
            zone: input.zone, view: input.view, takenAt: nowInstant(), takenBy: user.id,
          }
          // Primero la imagen: si algo falla, no queda una foto sin archivo en la galería.
          await db.photoFiles.put(
            fileRow(photo, { ...input, ...CAPTURE_LOOK, palette: paletteOf(link.patientId) }),
          )
          return photo
        })
      })
    }, 201),
  ),
]
