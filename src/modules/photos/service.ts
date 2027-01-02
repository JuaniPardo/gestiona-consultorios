import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { ApiError, isApiError, request, requestFile, transfer } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import { IS_DEMO } from '@/core/mode'
import type { LocalDate } from '@/core/time'
import type { CaptureInput, DecisionInput } from './schemas'
import type {
  CaptureLink, CaptureSession, ImageDecision, ImageUse, Photo, PhotoCopy, PhotoRecord, PhotoUpload, SignedUrl,
} from './types'

const org = (orgId: string) => `/organizations/${orgId}`
const patient = (orgId: string, patientId: string) => `${org(orgId)}/patients/${patientId}`

export type PhotoSize = 'original' | 'thumbnail'

/** La API comprueba el permiso y entrega una dirección de un minuto: se baja enseguida y no se guarda. */
async function privateImage(path: string, signal?: AbortSignal): Promise<Blob> {
  if (IS_DEMO) return requestFile(path, { signal })
  const { url } = await request<SignedUrl>(path, { signal })
  return (await transfer(url, { signal })).blob()
}

/** Una toma: la foto del celular o, en la demo, qué ilustración dibujar. `takenOn`, si salió de la galería. */
export type Shot = Omit<CaptureInput, 'variant'> & ({ variant: number } | { file: File; takenOn?: LocalDate })

const MAX_PHOTO_BYTES = 20 * 1024 * 1024
/** Lo que ya subió cada toma: reintentar no vuelve a mandar la imagen. */
const uploaded = new Map<string, string>()

async function savePhoto(orgId: string, linkId: string, shot: Shot, idempotencyKey: string): Promise<Photo> {
  const link = `${org(orgId)}/capture-links/${linkId}`
  const save = (body: unknown) => request<Photo>(`${link}/photos`, { method: 'POST', body, idempotencyKey })
  if (!('file' in shot)) return save(shot)
  const { file, ...input } = shot
  if (file.size > MAX_PHOTO_BYTES) throw new ApiError(0, { code: 'validation', message: 'La foto es demasiado pesada. El máximo es 20 MB.' })
  let uploadId = uploaded.get(idempotencyKey)
  if (!uploadId) {
    const upload = await request<PhotoUpload>(`${link}/uploads`, { method: 'POST' })
    await transfer(upload.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } })
    uploadId = upload.id
    uploaded.set(idempotencyKey, uploadId)
  }
  try {
    const photo = await save({ ...input, uploadId })
    uploaded.delete(idempotencyKey)
    return photo
  } catch (error) {
    // El archivo no sirvió: el próximo intento lo sube de nuevo. Una vinculación vencida no es culpa del archivo.
    if (isApiError(error, 'validation') && !(error.details as { reason?: string } | undefined)?.reason) uploaded.delete(idempotencyKey)
    throw error
  }
}

export const photosApi = {
  record: (orgId: string, patientId: string, signal?: AbortSignal) =>
    request<PhotoRecord>(`${patient(orgId, patientId)}/photos`, { signal }),
  file: (orgId: string, patientId: string, photoId: string, size: PhotoSize, signal?: AbortSignal) =>
    privateImage(`${patient(orgId, patientId)}/photos/${photoId}/${size}`, signal),
  decide: (orgId: string, patientId: string, body: DecisionInput, idempotencyKey: string) =>
    request<ImageDecision>(`${patient(orgId, patientId)}/image-decisions`, { method: 'POST', body, idempotencyKey }),
  copy: (orgId: string, patientId: string, photoId: string, use: ImageUse, idempotencyKey: string) =>
    request<PhotoCopy>(`${patient(orgId, patientId)}/photos/${photoId}/copies`, { method: 'POST', body: { use }, idempotencyKey }),
  void: (orgId: string, patientId: string, photoId: string, reason: string) =>
    request<void>(`${patient(orgId, patientId)}/photos/${photoId}/void`, { method: 'POST', body: { reason } }),
  copyImage: (orgId: string, patientId: string, copyId: string, signal?: AbortSignal) =>
    privateImage(`${patient(orgId, patientId)}/photo-copies/${copyId}/image`, signal),
  createLink: (orgId: string, patientId: string, encounterId: string, idempotencyKey: string) =>
    request<CaptureLink>(`${patient(orgId, patientId)}/encounters/${encounterId}/capture-links`, { method: 'POST', idempotencyKey }),
  capture: (orgId: string, linkId: string, signal?: AbortSignal) =>
    request<CaptureSession>(`${org(orgId)}/capture-links/${linkId}`, { signal }),
  confirm: (orgId: string, linkId: string) =>
    request<CaptureSession>(`${org(orgId)}/capture-links/${linkId}/confirm`, { method: 'POST' }),
  upload: savePhoto,
}

/** `live`: vuelve a consultar mientras el celular puede estar enviando. */
export function usePhotoRecord(patientId: string, { live = false } = {}) {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.photos(organization.id, patientId),
    queryFn: ({ signal }) => photosApi.record(organization.id, patientId, signal),
    enabled: can('clinical_photos.read'),
    // El nombre de la visita cambia al escribir la consulta o corregirla.
    staleTime: 0,
    refetchInterval: live ? 2000 : false,
  })
}

/** Dirección temporal de una imagen. Solo existe en esta pestaña y se descarta al salir. */
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => {
      setUrl(undefined)
      URL.revokeObjectURL(next)
    }
  }, [blob])
  return url
}

/** Pide una imagen privada y la deja lista para mostrar. */
function useImageUrl(id: string, variant: PhotoSize | 'copy', load: (orgId: string, signal: AbortSignal) => Promise<Blob>) {
  const { organization } = useOrganization()
  const { data: blob, error, refetch } = useQuery({
    queryKey: orgKeys.photoFile(organization.id, id, variant),
    queryFn: ({ signal }) => load(organization.id, signal),
    // El original no cambia nunca. Al salir de la pantalla no queda en memoria.
    staleTime: Infinity,
    gcTime: 0,
  })
  const url = useObjectUrl(blob)
  return { url, error, retry: () => void refetch() }
}

export const usePhotoUrl = (photo: Pick<Photo, 'id' | 'patientId'>, size: PhotoSize) =>
  useImageUrl(photo.id, size, (orgId, signal) => photosApi.file(orgId, photo.patientId, photo.id, size, signal))

export const useCopyUrl = (copy: PhotoCopy) =>
  useImageUrl(copy.id, 'copy', (orgId, signal) => photosApi.copyImage(orgId, copy.patientId, copy.id, signal))

/** Tras cualquier intento se relee: si se cortó la conexión, muestra lo que quedó guardado. */
function usePhotoMutation<V, R>(patientId: string, mutate: (orgId: string, variables: V) => Promise<R>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => mutate(organization.id, variables),
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.photos(organization.id, patientId) }),
  })
}

export const useDecide = (patientId: string) =>
  usePhotoMutation(patientId, (orgId, v: { input: DecisionInput; idempotencyKey: string }) =>
    photosApi.decide(orgId, patientId, v.input, v.idempotencyKey),
  )

export const useCopyPhoto = (patientId: string) =>
  usePhotoMutation(patientId, (orgId, v: { photoId: string; use: ImageUse; idempotencyKey: string }) =>
    photosApi.copy(orgId, patientId, v.photoId, v.use, v.idempotencyKey),
  )

export const useVoidPhoto = (patientId: string) =>
  usePhotoMutation(patientId, (orgId, v: { photoId: string; reason: string }) =>
    photosApi.void(orgId, patientId, v.photoId, v.reason),
  )

export const useCreateCaptureLink = (patientId: string) =>
  usePhotoMutation(patientId, (orgId, v: { encounterId: string; idempotencyKey: string }) =>
    photosApi.createLink(orgId, patientId, v.encounterId, v.idempotencyKey),
  )

export function useCaptureSession(linkId: string) {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.capture(organization.id, linkId),
    queryFn: ({ signal }) => photosApi.capture(organization.id, linkId, signal),
    enabled: can('clinical_photos.write'),
    // Se entera si en la MacBook se abrió otra visita.
    refetchInterval: 5000,
  })
}

function useCaptureMutation<V, R>(linkId: string, mutate: (orgId: string, variables: V) => Promise<R>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => mutate(organization.id, variables),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.capture(organization.id, linkId) }),
        // En el iPhone la galería es esta misma pestaña: no puede mostrar la lista anterior a la toma.
        client.invalidateQueries({ queryKey: orgKeys.allPhotos(organization.id) }),
      ]),
  })
}

export const useConfirmCapture = (linkId: string) =>
  useCaptureMutation(linkId, (orgId) => photosApi.confirm(orgId, linkId))

export const useUploadPhoto = (linkId: string) =>
  useCaptureMutation(linkId, (orgId, v: { input: Shot; idempotencyKey: string }) =>
    photosApi.upload(orgId, linkId, v.input, v.idempotencyKey),
  )
