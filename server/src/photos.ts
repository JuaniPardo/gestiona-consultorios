import { createHash, randomUUID } from 'node:crypto'
import { HttpProblem } from '@/core/http/problem'
import { addMinutes, today } from '@/core/time'
import type { EncounterContent, EncounterDraftContent } from '@/modules/clinical/types'
import { patientName } from '@/modules/patients/types'
import { decisionFor, includesFuture, stateOf } from '@/modules/photos/domain/consent'
import { instantOfDay } from '@/modules/photos/domain/takenOn'
import type { decisionSchema, savePhotoSchema } from '@/modules/photos/schemas'
import type {
  CaptureBlockedDetails, CaptureLink, CaptureSession, DecisionScope, ImageDecision, ImageUse, Photo, PhotoCopy, PhotoRecord,
  PhotoUpload, PhotoVisit, SignedUrl, UseBlockedDetails,
} from '@/modules/photos/types'
import type { z } from 'zod'
import type { Access } from './access'
import { asTreatingDoctor, loadEncounters, lockPatient, logRead, type ClinicalAccess } from './clinical'
import { isUuid } from './db'
import { audit } from './http'
import { inspect, MAX_PHOTO_BYTES, withoutMetadata } from './images'
import { TooLarge, unavailable, UPLOAD_SECONDS, VIEW_SECONDS, type Storage } from './storage'

const LINK_MINUTES = 10

// ---- Visitas y fotos

const toVisit = (e: { id: string; occurredAt: string } & (EncounterContent | EncounterDraftContent), open: boolean): PhotoVisit => ({
  id: e.id, occurredAt: e.occurredAt, reason: e.reason, open, procedures: e.procedures.map((p) => p.name).filter(Boolean),
})

async function visitsOf(access: ClinicalAccess, id?: string): Promise<PhotoVisit[]> {
  const { open, closed } = await loadEncounters(access, id)
  return [...open.map(({ content, ...d }) => toVisit({ ...d, ...content }, true)), ...closed.map((e) => toVisit(e, false))]
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
}

export async function getVisit(access: ClinicalAccess, id: string): Promise<PhotoVisit> {
  const visit = isUuid(id) ? (await visitsOf(access, id))[0] : undefined
  if (!visit) throw new HttpProblem('not_found', 'No encontramos esa visita')
  return visit
}

interface PhotoRow {
  id: string
  organization_id: string
  patient_id: string
  encounter_id: string
  zone: Photo['zone']
  view: Photo['view']
  taken_at: Date
  uploaded_by: string
  author_name: string
  voided_at: Date | null
  void_reason: string | null
  voided_by_name: string | null
}

const toPhoto = (r: PhotoRow): Photo => ({
  id: r.id, organizationId: r.organization_id, patientId: r.patient_id, encounterId: r.encounter_id, zone: r.zone, view: r.view,
  takenAt: r.taken_at.toISOString(), takenBy: r.uploaded_by,
})

/** `id` y `encounterId` opcionales. Incluye las anuladas. */
async function photoRows({ db, organization, patientId }: ClinicalAccess, filter: { id?: string; encounterId?: string } = {}) {
  const { rows } = await db.query<PhotoRow>(
    `SELECT f.*, u.full_name AS author_name, v.full_name AS voided_by_name
     FROM clinical.photos f JOIN users u ON u.id = f.uploaded_by LEFT JOIN users v ON v.id = f.voided_by
     WHERE f.organization_id = $1 AND f.patient_id = $2 AND ($3::uuid IS NULL OR f.id = $3) AND ($4::uuid IS NULL OR f.encounter_id = $4)
     ORDER BY f.taken_at DESC, f.id`,
    [organization.id, patientId, filter.id ?? null, filter.encounterId ?? null],
  )
  return rows
}

/** Una foto ajena, una anulada y una inexistente responden igual. */
export async function getPhoto(access: ClinicalAccess, id: string): Promise<Photo> {
  const row = isUuid(id) ? (await photoRows(access, { id }))[0] : undefined
  if (!row || row.voided_at) throw new HttpProblem('not_found', 'No encontramos esa foto')
  return toPhoto(row)
}

export async function voidPhoto(access: ClinicalAccess, id: string, reason: string): Promise<void> {
  await lockPatient(access)
  const row = isUuid(id) ? (await photoRows(access, { id }))[0] : undefined
  // Reintento de una anulación que ya se guardó.
  if (row?.voided_at) return
  const photo = await getPhoto(access, id)
  await access.db.query(
    'UPDATE clinical.photos SET voided_at = now(), voided_by = $3, void_reason = $4 WHERE organization_id = $1 AND id = $2',
    [access.organization.id, photo.id, access.userId, reason],
  )
  await audit(access, 'photos.void', { type: 'photo', id: photo.id })
}

// ---- Archivos

type FileName = 'original' | 'miniatura' | `copias/${string}`
/** La clave sale de la fila que la base dejó leer, nunca de lo que mandó el navegador. */
const keyOf = (photo: Photo, file: FileName) => `${photo.organizationId}/${photo.patientId}/${photo.id}/${file}`
const incomingKey = (link: CaptureLink, uploadId: string) => `incoming/${link.organizationId}/${link.id}/${uploadId}`

const need = (storage: Storage | undefined): Storage => {
  if (!storage) throw new HttpProblem('provider_unavailable', 'Las fotos todavía no están configuradas en este consultorio')
  return storage
}

/** Dirección de una imagen, con los permisos ya comprobados. */
export async function signPhoto(access: ClinicalAccess, storage: Storage | undefined, id: string, size: 'original' | 'thumbnail'): Promise<SignedUrl> {
  const photo = await getPhoto(access, id)
  if (size === 'original') await logRead(access, 'photos.original.read', 'photo', photo.id)
  return need(storage).sign('GET', keyOf(photo, size === 'original' ? 'original' : 'miniatura'), VIEW_SECONDS)
}

// ---- Autorizaciones

interface DecisionRow {
  id: string
  organization_id: string
  patient_id: string
  use: ImageDecision['use']
  decision: ImageDecision['decision']
  scope: DecisionScope['kind']
  includes_future: boolean
  encounter_id: string | null
  photo_ids: string[]
  evidence: string
  expires_on: string | null
  recorded_by: string
  author_name: string
  recorded_at: Date
}

const scopeOf = (r: DecisionRow): DecisionScope =>
  r.scope === 'encounter' ? { kind: 'encounter', encounterId: r.encounter_id! }
  : r.scope === 'photos' ? { kind: 'photos', photoIds: r.photo_ids }
  : { kind: 'all', includesFuture: r.includes_future }

/** De la primera a la vigente. */
export async function loadDecisions({ db, organization, patientId }: ClinicalAccess): Promise<PhotoRecord['decisions']> {
  const { rows } = await db.query<DecisionRow>(
    `SELECT d.*, d.expires_on::text AS expires_on, u.full_name AS author_name,
       ARRAY(SELECT x.photo_id FROM clinical.image_use_decision_photos x
             WHERE x.organization_id = d.organization_id AND x.decision_id = d.id ORDER BY x.photo_id) AS photo_ids
     FROM clinical.image_use_decisions d JOIN users u ON u.id = d.recorded_by
     WHERE d.organization_id = $1 AND d.patient_id = $2 ORDER BY d.sequence`,
    [organization.id, patientId],
  )
  return rows.map((r, i) => ({
    // El orden propio de la paciente: el número de la base cuenta también a otras instituciones.
    id: r.id, organizationId: r.organization_id, patientId: r.patient_id, sequence: i + 1, use: r.use, decision: r.decision,
    scope: scopeOf(r), evidence: r.evidence, expiresOn: r.expires_on ?? undefined, recordedBy: r.recorded_by, authorName: r.author_name,
    recordedAt: r.recorded_at.toISOString(),
  }))
}

/** Llamar dentro de `createOnce` y con la paciente retenida. */
export async function insertDecision(access: ClinicalAccess, input: z.output<typeof decisionSchema>): Promise<string> {
  const { db, organization, patientId, userId } = access
  const { scope, use, decision, evidence, expiresOn } = input
  if (scope.kind === 'encounter') await getVisit(access, scope.encounterId)
  const photoIds = scope.kind === 'photos' ? [...new Set(scope.photoIds)] : []
  for (const id of photoIds) await getPhoto(access, id)
  if (expiresOn && decision !== 'granted') throw new HttpProblem('validation', 'Solo una autorización puede vencer')
  if (expiresOn && expiresOn < today(organization.timezone)) {
    throw new HttpProblem('validation', 'Esa fecha ya pasó', { fields: { expiresOn: 'Esa fecha ya pasó' } })
  }
  if (decision === 'revoked' && !(await loadDecisions(access)).some((d) => d.use === use && d.decision === 'granted')) {
    throw new HttpProblem('validation', 'No hay una autorización para revocar. Registrá un rechazo.')
  }
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO clinical.image_use_decisions
       (organization_id, patient_id, use, decision, scope, includes_future, encounter_id, evidence, expires_on, recorded_by, recorded_at)
     -- Con la hora en que se guarda, no la de inicio: separa lo ya tomado de lo que venga.
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, clock_timestamp()) RETURNING id`,
    [
      organization.id, patientId, use, decision, scope.kind, scope.kind !== 'all' || includesFuture(decision),
      scope.kind === 'encounter' ? scope.encounterId : null, evidence, expiresOn ?? null, userId,
    ],
  )
  const id = rows[0]!.id
  if (photoIds.length) {
    await db.query(
      `INSERT INTO clinical.image_use_decision_photos (organization_id, decision_id, patient_id, photo_id)
       SELECT $1, $2, $3, unnest($4::uuid[])`, [organization.id, id, patientId, photoIds])
  }
  await audit(access, 'photos.decision', { type: 'image_use_decision', id }, { use, decision, scope: scope.kind })
  return id
}

/** Única puerta de salida: devuelve la autorización vigente o bloquea. La base comprueba lo mismo al guardar. */
async function requireUse(access: ClinicalAccess, photo: Photo, use: ImageUse): Promise<ImageDecision> {
  const decision = decisionFor(await loadDecisions(access), photo, use)
  const state = stateOf(decision, today(access.organization.timezone))
  if (!decision || state !== 'granted') {
    const details: UseBlockedDetails = { reason: 'image_use_not_authorized', state }
    throw new HttpProblem('permission_denied', 'La paciente no tiene una autorización vigente para este uso', details)
  }
  return decision
}

async function loadCopies({ db, organization, patientId }: ClinicalAccess, id?: string): Promise<PhotoRecord['copies']> {
  const { rows } = await db.query<{
    id: string; organization_id: string; patient_id: string; photo_id: string; use: ImageUse; decision_id: string
    created_by: string; author_name: string; created_at: Date
  }>(
    `SELECT c.*, u.full_name AS author_name FROM clinical.photo_copies c JOIN users u ON u.id = c.created_by
     WHERE c.organization_id = $1 AND c.patient_id = $2 AND ($3::uuid IS NULL OR c.id = $3) ORDER BY c.created_at, c.id`,
    [organization.id, patientId, id ?? null],
  )
  return rows.map((r) => ({
    id: r.id, organizationId: r.organization_id, patientId: r.patient_id, photoId: r.photo_id, use: r.use, decisionId: r.decision_id,
    createdBy: r.created_by, authorName: r.author_name, createdAt: r.created_at.toISOString(),
  }))
}

/** La autorización se comprueba en cada intento, también al reintentar. */
export async function copyPhoto(
  access: ClinicalAccess, storage: Storage | undefined, photoId: string, use: ImageUse,
  once: (build: () => Promise<string>) => Promise<string>,
): Promise<PhotoCopy> {
  const files = need(storage)
  await lockPatient(access)
  const photo = await getPhoto(access, photoId)
  const decision = await requireUse(access, photo, use)
  const id = await once(async () => {
    const copyId = randomUUID()
    const original = await files.get(keyOf(photo, 'original'), MAX_PHOTO_BYTES)
    if (!original) throw unavailable()
    await access.db.query(
      `INSERT INTO clinical.photo_copies (id, organization_id, patient_id, photo_id, use, decision_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [copyId, access.organization.id, access.patientId, photo.id, use, decision.id, access.userId],
    )
    await audit(access, 'photos.copy', { type: 'photo', id: photo.id }, { use, copyId })
    await files.put(keyOf(photo, `copias/${copyId}`), await withoutMetadata(original), 'image/jpeg')
    return copyId
  })
  const { authorName: _name, ...copy } = (await loadCopies(access, id))[0]!
  return copy
}

/** Una copia ya pedida tampoco se entrega si el permiso se retiró después. */
export async function signCopy(access: ClinicalAccess, storage: Storage | undefined, id: string): Promise<SignedUrl> {
  const copy = isUuid(id) ? (await loadCopies(access, id))[0] : undefined
  if (!copy) throw new HttpProblem('not_found', 'No encontramos esa copia')
  const photo = await getPhoto(access, copy.photoId)
  await requireUse(access, photo, copy.use)
  return need(storage).sign('GET', keyOf(photo, `copias/${copy.id}`), VIEW_SECONDS)
}

export async function loadPhotoRecord(access: ClinicalAccess): Promise<PhotoRecord> {
  const visits = await visitsOf(access)
  const rows = await photoRows(access)
  const decisions = await loadDecisions(access)
  const copies = await loadCopies(access)
  await logRead(access, 'photos.gallery.read', 'patient', access.patientId)
  return {
    visits,
    photos: rows.filter((r) => !r.voided_at).map((r) => ({ ...toPhoto(r), authorName: r.author_name })),
    voidedPhotos: rows.filter((r) => r.voided_at).map((r) => ({
      ...toPhoto(r), authorName: r.author_name,
      voided: { at: r.voided_at!.toISOString(), reason: r.void_reason!, authorName: r.voided_by_name ?? 'Sin dato' },
    })),
    decisions,
    copies,
  }
}

// ---- Captura desde el celular

interface LinkRow {
  id: string
  organization_id: string
  patient_id: string
  encounter_id: string
  professional_id: string
  created_at: Date
  expires_at: Date
  confirmed_at: Date | null
  replaced_by: string | null
}

const toLink = (r: LinkRow): CaptureLink => ({
  id: r.id, organizationId: r.organization_id, patientId: r.patient_id, encounterId: r.encounter_id, professionalId: r.professional_id,
  createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString(), confirmedAt: r.confirmed_at?.toISOString(),
  replacedBy: r.replaced_by ?? undefined,
})

/** Una sola visita vinculada por vez: el celular nunca sigue guardando en la anterior. */
export async function insertLink(access: ClinicalAccess, encounterId: string): Promise<string> {
  const { db, organization, patientId, professionalId } = access
  // Dos vinculaciones a la vez se ordenan: siempre queda vigente una sola.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`capture:${professionalId}`])
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO clinical.capture_links (organization_id, patient_id, encounter_id, professional_id, expires_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [organization.id, patientId, encounterId, professionalId, addMinutes(new Date().toISOString(), LINK_MINUTES)],
  )
  const id = rows[0]!.id
  await db.query(
    'UPDATE clinical.capture_links SET replaced_by = $3 WHERE organization_id = $1 AND professional_id = $2 AND replaced_by IS NULL AND id <> $3',
    [organization.id, professionalId, id],
  )
  return id
}

export interface LinkAccess extends ClinicalAccess {
  link: CaptureLink
}

/** Solo la profesional que emitió la vinculación puede usarla, y mientras atienda a la paciente. */
export async function findLink(access: Access, id: string, lock = false): Promise<LinkAccess> {
  const { rows } = isUuid(id)
    ? await access.db.query<LinkRow>(
        `SELECT * FROM clinical.capture_links WHERE organization_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}`, [access.organization.id, id])
    : { rows: [] }
  if (!rows[0]) throw new HttpProblem('not_found', 'No encontramos esa vinculación')
  return { ...(await asTreatingDoctor(access, rows[0].patient_id)), link: toLink(rows[0]) }
}

export async function sessionOf(access: LinkAccess): Promise<CaptureSession> {
  const { link, patient } = access
  const visit = await getVisit(access, link.encounterId)
  const rows = await photoRows(access, { encounterId: link.encounterId })
  return { link, visit, patientName: patientName(patient), photos: rows.filter((r) => !r.voided_at).map(toPhoto) }
}

function blockCapture(reason: CaptureBlockedDetails['reason'], message: string): never {
  throw new HttpProblem('validation', message, { reason } satisfies CaptureBlockedDetails)
}

/** Corroborar paciente y visita en el celular. También renueva una vinculación caducada. */
export async function confirmLink(access: LinkAccess): Promise<CaptureSession> {
  if (access.link.replacedBy) blockCapture('link_replaced', 'Se abrió otra visita después de esta')
  const now = new Date().toISOString()
  const { rows } = await access.db.query<LinkRow>(
    'UPDATE clinical.capture_links SET confirmed_at = $3, expires_at = $4 WHERE organization_id = $1 AND id = $2 RETURNING *',
    [access.organization.id, access.link.id, now, addMinutes(now, LINK_MINUTES)],
  )
  return sessionOf({ ...access, link: toLink(rows[0]!) })
}

function assertLive(link: CaptureLink) {
  if (link.replacedBy) blockCapture('link_replaced', 'Se abrió otra visita después de esta. La foto no se guardó.')
  if (!link.confirmedAt) blockCapture('link_unconfirmed', 'Confirmá la paciente y la visita antes de guardar')
  if (link.expiresAt <= new Date().toISOString()) {
    blockCapture('link_expired', 'La vinculación caducó. Confirmá de nuevo la paciente y la visita.')
  }
}

/** El celular sube directo a un lugar de paso, que ninguna pantalla muestra. */
export async function createUpload({ link }: LinkAccess, storage: Storage | undefined): Promise<PhotoUpload> {
  const files = need(storage)
  assertLive(link)
  const id = randomUUID()
  return { id, ...(await files.sign('PUT', incomingKey(link, id), UPLOAD_SECONDS)) }
}

/**
 * Comprueba la imagen que llegó y la guarda en su lugar definitivo, al que el navegador no
 * puede escribir. Con la vinculación retenida: abrir otra visita espera a que esto termine.
 */
export async function savePhoto(access: LinkAccess, storage: Storage | undefined, input: z.output<typeof savePhotoSchema>): Promise<string> {
  const files = need(storage)
  const { link, organization, patientId, userId, db } = access
  assertLive(link)
  if (input.patientId !== link.patientId || input.encounterId !== link.encounterId) {
    throw new HttpProblem('validation', 'La foto no corresponde a esta visita')
  }
  if (input.takenOn && input.takenOn > today(organization.timezone)) {
    throw new HttpProblem('validation', 'Esa fecha todavía no llegó', { fields: { takenOn: 'Esa fecha todavía no llegó' } })
  }
  const bytes = await files.get(incomingKey(link, input.uploadId), MAX_PHOTO_BYTES).catch((error: unknown) => {
    throw error instanceof TooLarge ? new HttpProblem('validation', 'La foto es demasiado pesada. El máximo es 20 MB.') : error
  })
  if (!bytes) throw new HttpProblem('validation', 'La foto no terminó de llegar. Volvé a enviarla.')
  const image = await inspect(bytes)
  if (!image) throw new HttpProblem('validation', 'Ese archivo no es una foto que podamos guardar. Usá JPG, PNG o WebP.')

  await lockPatient(access)
  // La consulta pudo descartarse desde la computadora.
  await getVisit(access, link.encounterId)
  const { rows } = await db.query<PhotoRow>(
    `INSERT INTO clinical.photos (organization_id, patient_id, encounter_id, zone, view, taken_at, content_type, byte_size, sha256, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, coalesce($10::timestamptz, clock_timestamp()), $6, $7, $8, $9) RETURNING *`,
    [
      organization.id, patientId, link.encounterId, input.zone, input.view, image.contentType, bytes.length,
      createHash('sha256').update(bytes).digest(), userId,
      input.takenOn ? instantOfDay(input.takenOn, organization.timezone) : null,
    ],
  )
  const photo = toPhoto(rows[0]!)
  await audit(access, 'photos.create', { type: 'photo', id: photo.id }, input.takenOn ? { source: 'gallery', takenOn: input.takenOn } : {})
  // Si algo de esto falla, tampoco queda la fila: nunca hay una foto sin archivo en la galería.
  await files.put(keyOf(photo, 'original'), bytes, image.contentType)
  await files.put(keyOf(photo, 'miniatura'), image.thumbnail, 'image/jpeg')
  return photo.id
}

export const getLink = async (access: Access, id: string): Promise<CaptureLink> => (await findLink(access, id)).link
