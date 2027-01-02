import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { AmendEncounterInput, CloseEncounterInput, InitialSummaryInput, PlanChangeInput, TemplateInput } from './schemas'
import type { ClinicalRecord, EncounterDraft, EncounterDraftContent, PlanRevision, ProcedureTemplate } from './types'

const base = (orgId: string, patientId: string) => `/organizations/${orgId}/patients/${patientId}`

/** Consulta propia sin cerrar, para la bandeja. */
export interface OpenEncounter {
  id: string
  patientId: string
  patientName: string
  occurredAt: string
  reason: string
}

/** Último guardado de un borrador al salir de la pantalla: la ficha lo espera antes de leerse. */
const leaving = new Map<string, Promise<unknown>>()

export const clinicalApi = {
  record: (orgId: string, patientId: string, signal?: AbortSignal) =>
    request<ClinicalRecord>(`${base(orgId, patientId)}/clinical-record`, { signal }),
  changePlan: (
    orgId: string,
    patientId: string,
    body: { baseRevision: number; change: PlanChangeInput; encounterId?: string },
    idempotencyKey: string,
  ) =>
    request<PlanRevision>(`${base(orgId, patientId)}/plan-revisions`, { method: 'POST', body, idempotencyKey }),
  addInitialSummary: (orgId: string, patientId: string, body: InitialSummaryInput, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/initial-summary`, { method: 'POST', body, idempotencyKey }),
  grantAccess: (orgId: string, patientId: string, reason: string, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/access-grants`, { method: 'POST', body: { reason }, idempotencyKey }),
  openEncounters: (orgId: string, signal?: AbortSignal) =>
    request<OpenEncounter[]>(`/organizations/${orgId}/open-encounters`, { signal }),
  startEncounter: (orgId: string, patientId: string, appointmentId?: string) =>
    request<EncounterDraft>(`${base(orgId, patientId)}/encounters`, { method: 'POST', body: { appointmentId } }),
  saveDraft: (orgId: string, patientId: string, id: string, body: { version: number; content: EncounterDraftContent }) =>
    request<EncounterDraft>(`${base(orgId, patientId)}/encounters/${id}`, { method: 'PUT', body }),
  discardEncounter: (orgId: string, patientId: string, id: string) =>
    request<void>(`${base(orgId, patientId)}/encounters/${id}`, { method: 'DELETE' }),
  closeEncounter: (orgId: string, patientId: string, id: string, body: CloseEncounterInput) =>
    request<void>(`${base(orgId, patientId)}/encounters/${id}/close`, { method: 'POST', body }),
  amendEncounter: (orgId: string, patientId: string, id: string, body: AmendEncounterInput, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/encounters/${id}/amendments`, { method: 'POST', body, idempotencyKey }),
  addAlert: (orgId: string, patientId: string, text: string, idempotencyKey: string) =>
    request<void>(`${base(orgId, patientId)}/alerts`, { method: 'POST', body: { text }, idempotencyKey }),
  retireAlert: (orgId: string, patientId: string, id: string) =>
    request<void>(`${base(orgId, patientId)}/alerts/${id}`, { method: 'DELETE' }),
  templates: (orgId: string, signal?: AbortSignal) =>
    request<ProcedureTemplate[]>(`/organizations/${orgId}/procedure-templates`, { signal }),
  createTemplate: (orgId: string, body: TemplateInput, idempotencyKey: string) =>
    request<ProcedureTemplate>(`/organizations/${orgId}/procedure-templates`, { method: 'POST', body, idempotencyKey }),
  updateTemplate: (orgId: string, id: string, version: number, input: TemplateInput) =>
    request<ProcedureTemplate>(`/organizations/${orgId}/procedure-templates/${id}`, { method: 'PUT', body: { ...input, version } }),
  deleteTemplate: (orgId: string, id: string) =>
    request<void>(`/organizations/${orgId}/procedure-templates/${id}`, { method: 'DELETE' }),
}

/** Solo se pide con permiso clínico; la API lo vuelve a comprobar. */
export function useClinicalRecord(patientId: string, options: { refetchOnMount?: 'always' } = {}) {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.clinical(organization.id, patientId),
    queryFn: async ({ signal }) => {
      await leaving.get(patientId)
      return clinicalApi.record(organization.id, patientId, signal)
    },
    enabled: can('clinical_records.read'),
    ...options,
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
  useClinicalMutation(patientId, (orgId, { idempotencyKey, ...body }: { baseRevision: number; change: PlanChangeInput; encounterId?: string; idempotencyKey: string }) =>
    clinicalApi.changePlan(orgId, patientId, body, idempotencyKey),
  )

export const useAddInitialSummary = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { input: InitialSummaryInput; idempotencyKey: string }) =>
    clinicalApi.addInitialSummary(orgId, patientId, v.input, v.idempotencyKey),
  )

export const useGrantAccess = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { reason: string; idempotencyKey: string }) =>
    clinicalApi.grantAccess(orgId, patientId, v.reason, v.idempotencyKey),
  )

export const useAddAlert = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { text: string; idempotencyKey: string }) =>
    clinicalApi.addAlert(orgId, patientId, v.text, v.idempotencyKey),
  )

export const useRetireAlert = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, id: string) => clinicalApi.retireAlert(orgId, patientId, id))

export const useAmendEncounter = (patientId: string) =>
  useClinicalMutation(patientId, (orgId, v: { id: string; body: AmendEncounterInput; idempotencyKey: string }) =>
    clinicalApi.amendEncounter(orgId, patientId, v.id, v.body, v.idempotencyKey),
  )

export function useOpenEncounters() {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.openEncounters(organization.id),
    queryFn: ({ signal }) => clinicalApi.openEncounters(organization.id, signal),
    enabled: can('clinical_records.read'),
  })
}

/** Empezar, cerrar o descartar una consulta también mueve la agenda y los pendientes. */
function useEncounterMutation<V, R>(mutate: (orgId: string, variables: V) => Promise<R>, patientOf: (variables: V) => string) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => mutate(organization.id, variables),
    onSettled: (_data, _error, variables) =>
      Promise.all(
        [
          orgKeys.clinical(organization.id, patientOf(variables)),
          orgKeys.openEncounters(organization.id),
          orgKeys.followUps(organization.id),
          orgKeys.appointments(organization.id),
          orgKeys.availability(organization.id),
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  })
}

export const useStartEncounter = () =>
  useEncounterMutation(
    (orgId, v: { patientId: string; appointmentId?: string }) => clinicalApi.startEncounter(orgId, v.patientId, v.appointmentId),
    (v) => v.patientId,
  )

export const useDiscardEncounter = (patientId: string) =>
  useEncounterMutation((orgId, id: string) => clinicalApi.discardEncounter(orgId, patientId, id), () => patientId)

export const useCloseEncounter = (patientId: string) =>
  useEncounterMutation(
    (orgId, v: { id: string; body: CloseEncounterInput }) => clinicalApi.closeEncounter(orgId, patientId, v.id, v.body),
    () => patientId,
  )

/** Al salir de la consulta: termina de guardar y recién después deja leer la ficha de nuevo. */
export function useLeaveEncounter(patientId: string) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return (saving: Promise<unknown>) => {
    const settled = saving.finally(() => {
      if (leaving.get(patientId) === settled) leaving.delete(patientId)
      void client.invalidateQueries({ queryKey: orgKeys.clinical(organization.id, patientId) })
      void client.invalidateQueries({ queryKey: orgKeys.openEncounters(organization.id) })
      // Las fotos nombran la visita por su motivo.
      void client.invalidateQueries({ queryKey: orgKeys.photos(organization.id, patientId) })
    })
    leaving.set(patientId, settled)
  }
}

export function useTemplates() {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.templates(organization.id),
    queryFn: ({ signal }) => clinicalApi.templates(organization.id, signal),
    enabled: can('clinical_records.read'),
  })
}

function useTemplateMutation<V>(mutate: (orgId: string, variables: V) => Promise<unknown>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => mutate(organization.id, variables),
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.templates(organization.id) }),
  })
}

export const useSaveTemplate = () =>
  useTemplateMutation((orgId, v: { current?: ProcedureTemplate; input: TemplateInput; idempotencyKey: string }) =>
    v.current
      ? clinicalApi.updateTemplate(orgId, v.current.id, v.current.version, v.input)
      : clinicalApi.createTemplate(orgId, v.input, v.idempotencyKey),
  )

export const useDeleteTemplate = () => useTemplateMutation((orgId, id: string) => clinicalApi.deleteTemplate(orgId, id))
