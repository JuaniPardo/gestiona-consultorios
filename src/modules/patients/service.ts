import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { PatientInput } from './schemas'
import type { Patient } from './types'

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
