import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import { shrinkPhoto } from './avatarFile'
import { MAX_AVATARS, type PatientInput } from './schemas'
import type { Patient, PatientAvatar } from './types'

export interface PatientPage {
  items: Patient[]
  total: number
}

export const patientsApi = {
  list: (orgId: string, params: { q?: string; limit?: number }, signal?: AbortSignal) =>
    request<PatientPage>(`/organizations/${orgId}/patients`, { query: params, signal }),
  get: (orgId: string, id: string, signal?: AbortSignal) =>
    request<Patient>(`/organizations/${orgId}/patients/${id}`, { signal }),
  create: (orgId: string, input: PatientInput, options: { idempotencyKey: string; acceptDuplicates?: boolean }) =>
    request<Patient>(`/organizations/${orgId}/patients`, {
      method: 'POST',
      body: { ...input, acceptDuplicates: options.acceptDuplicates ?? false },
      idempotencyKey: options.idempotencyKey,
    }),
  update: (orgId: string, id: string, version: number, input: PatientInput) =>
    request<Patient>(`/organizations/${orgId}/patients/${id}`, { method: 'PATCH', body: { ...input, version } }),
  avatars: (orgId: string, ids: string[]) =>
    request<PatientAvatar[]>(`/organizations/${orgId}/patient-avatars`, { query: { ids: ids.join(',') } }),
  /** Sin imagen, solo en la demo: la API simulada pone una ilustración. */
  setAvatar: (orgId: string, id: string, image?: string) =>
    request<Patient>(`/organizations/${orgId}/patients/${id}/avatar`, { method: 'PUT', body: { image } }),
  removeAvatar: (orgId: string, id: string) =>
    request<Patient>(`/organizations/${orgId}/patients/${id}/avatar`, { method: 'DELETE' }),
}

export function usePatients(q: string, options: { limit?: number; enabled?: boolean } = {}) {
  const { organization } = useOrganization()
  const { limit = 20, enabled = true } = options
  return useQuery({
    queryKey: [...orgKeys.patients(organization.id), 'list', q, limit],
    queryFn: ({ signal }) => patientsApi.list(organization.id, { q: q || undefined, limit }, signal),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function usePatient(id: string | undefined) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.patients(organization.id), 'detail', id],
    queryFn: ({ signal }) => patientsApi.get(organization.id, id!, signal),
    enabled: Boolean(id),
  })
}

export function useCreatePatient() {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (v: { input: PatientInput; idempotencyKey: string; acceptDuplicates?: boolean }) =>
      patientsApi.create(organization.id, v.input, v),
    // También al fallar: una respuesta perdida puede haberse guardado igual.
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.patients(organization.id) }),
  })
}

export function useUpdatePatient() {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; version: number; input: PatientInput }) =>
      patientsApi.update(organization.id, v.id, v.version, v.input),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.patients(organization.id) }),
        // Los turnos muestran el nombre de la paciente.
        client.invalidateQueries({ queryKey: orgKeys.appointments(organization.id) }),
      ]),
  })
}

/** Lo que se está juntando para pedir, por institución. */
const batches = new Map<string, { ids: Set<string>; result: Promise<Map<string, string>> }>()

/** Las fotos de una lista salen en un solo pedido, no en uno por fila. */
function loadAvatar(orgId: string, id: string): Promise<string | null> {
  let batch = batches.get(orgId)
  if (!batch || batch.ids.size >= MAX_AVATARS) {
    const ids = new Set<string>()
    const result = new Promise((resolve) => setTimeout(resolve, 20)).then(async () => {
      if (batches.get(orgId)?.ids === ids) batches.delete(orgId)
      return new Map((await patientsApi.avatars(orgId, [...ids])).map((a) => [a.id, a.image]))
    })
    batch = { ids, result }
    batches.set(orgId, batch)
  }
  batch.ids.add(id)
  return batch.result.then((images) => images.get(id) ?? null)
}

/** Foto de perfil, si tiene. Nunca bloquea: mientras no llega, o si falla, quedan las iniciales. */
export function useAvatar(avatarId: string | undefined) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: orgKeys.avatar(organization.id, avatarId ?? ''),
    queryFn: () => loadAvatar(organization.id, avatarId!),
    enabled: Boolean(avatarId),
    // Una foto nueva trae otro identificador, así que lo ya bajado no vence.
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  }).data
}

/** Con archivo la cambia, sin archivo la quita. En la demo no hay archivos: `example` pone una ilustración. */
export function useSaveAvatar(patientId: string) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (v: { file: File } | 'example' | 'remove') => {
      if (v === 'remove') return patientsApi.removeAvatar(organization.id, patientId)
      if (v === 'example') return patientsApi.setAvatar(organization.id, patientId)
      return patientsApi.setAvatar(organization.id, patientId, await shrinkPhoto(v.file))
    },
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.patients(organization.id) }),
  })
}
