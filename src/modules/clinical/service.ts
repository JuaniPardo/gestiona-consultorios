import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { InitialSummaryInput, PlanChangeInput } from './schemas'
import type { ClinicalRecord, PlanRevision } from './types'

const base = (orgId: string, patientId: string) => `/organizations/${orgId}/patients/${patientId}`

export const clinicalApi = {
  record: (orgId: string, patientId: string, signal?: AbortSignal) =>
    request<ClinicalRecord>(`${base(orgId, patientId)}/clinical-record`, { signal }),
  changePlan: (
    orgId: string,
    patientId: string,
    body: { baseRevision: number; change: PlanChangeInput },
    idempotencyKey: string,
  ) =>
    request<PlanRevision>(`${base(orgId, patientId)}/plan-revisions`, { method: 'POST', body, idempotencyKey }),
  addInitialSummary: (orgId: string, patientId: string, body: InitialSummaryInput, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/initial-summary`, { method: 'POST', body, idempotencyKey }),
  grantAccess: (orgId: string, patientId: string, reason: string, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/access-grants`, { method: 'POST', body: { reason }, idempotencyKey }),
}

/** Solo se pide con permiso clínico; la API lo vuelve a comprobar. */
export function useClinicalRecord(patientId: string) {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.clinical(organization.id, patientId),
    queryFn: ({ signal }) => clinicalApi.record(organization.id, patientId, signal),
    enabled: can('clinical_records.read'),
  })
}

/** Tras cualquier intento se relee la ficha: si se cortó la conexión, muestra lo que quedó guardado. */
function useClinicalMutation<V>(patientId: string, mutate: (orgId: string, variables: V) => Promise<unknown>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => mutate(organization.id, variables),
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.clinical(organization.id, patientId) }),
  })
}

export const useChangePlan = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { baseRevision: number; change: PlanChangeInput; idempotencyKey: string }) =>
    clinicalApi.changePlan(orgId, patientId, { baseRevision: v.baseRevision, change: v.change }, v.idempotencyKey),
  )

export const useAddInitialSummary = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { input: InitialSummaryInput; idempotencyKey: string }) =>
    clinicalApi.addInitialSummary(orgId, patientId, v.input, v.idempotencyKey),
  )

export const useGrantAccess = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { reason: string; idempotencyKey: string }) =>
    clinicalApi.grantAccess(orgId, patientId, v.reason, v.idempotencyKey),
  )
