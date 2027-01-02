import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import { IS_DEMO } from '@/core/mode'
import { dayRange, type Instant, type LocalDate } from '@/core/time'
import { useSendToGoogle } from '@/modules/agenda/service'
import type { AppointmentView } from '@/modules/agenda/types'
import type { Service } from '@/modules/catalog/types'
import type { Patient } from '@/modules/patients/types'
import type { Completion } from './schemas'
import type { GoogleEventView, ReconciliationWeek } from './types'

const SYNC_POLL_MS = 1_500

const appointmentPath = (orgId: string, id: string) => `/organizations/${orgId}/appointments/${id}`
const classificationPath = (orgId: string, eventId: string) =>
  `/organizations/${orgId}/calendar-events/${eventId}/classification`

export const reconciliationApi = {
  week: (orgId: string, range: { from: Instant; to: Instant }, signal?: AbortSignal) =>
    request<ReconciliationWeek>(`/organizations/${orgId}/reconciliation`, { query: range, signal }),
  complete: (orgId: string, id: string, body: Completion) =>
    request<AppointmentView>(`${appointmentPath(orgId, id)}/complete`, { method: 'POST', body }),
  unlink: (orgId: string, id: string, version: number, serviceId?: string) =>
    request<AppointmentView>(`${appointmentPath(orgId, id)}/unlink`, { method: 'POST', body: { version, serviceId } }),
  googleEvent: (orgId: string, id: string, signal?: AbortSignal) =>
    request<GoogleEventView>(`${appointmentPath(orgId, id)}/google-event`, { signal }),
  classify: (orgId: string, eventId: string, as: 'block' | 'appointment' | null) =>
    as
      ? request<void>(classificationPath(orgId, eventId), { method: 'PUT', body: { as } })
      : request<void>(classificationPath(orgId, eventId), { method: 'DELETE' }),
  similarPatients: (orgId: string, q: string, signal?: AbortSignal) =>
    request<Patient[]>(`/organizations/${orgId}/patients-similar`, { query: { q }, signal }),
  setAliases: (orgId: string, serviceId: string, aliases: string[]) =>
    request<Service>(`/organizations/${orgId}/services/${serviceId}`, { method: 'PATCH', body: { aliases } }),
}

/** Cuelga de los turnos: cualquier cambio en la agenda también la actualiza. */
const weekKey = (orgId: string) => [...orgKeys.appointments(orgId), 'reconciliation'] as const

export function useReconciliationWeek(weekStart: LocalDate, options: { enabled?: boolean } = {}) {
  const { organization } = useOrganization()
  const range = dayRange(weekStart, organization.timezone, 7)
  return useQuery({
    queryKey: [...weekKey(organization.id), weekStart],
    queryFn: ({ signal }) => reconciliationApi.week(organization.id, range, signal),
    enabled: options.enabled ?? true,
    // Mientras haya algo saliendo hacia Google, volver a mirar.
    refetchInterval: ({ state }) => (state.data?.appointments.some((a) => a.sync === 'pending') ? (IS_DEMO ? SYNC_POLL_MS : 10_000) : false),
  })
}

export function useGoogleEvent(appointmentId: string | null) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.appointments(organization.id), 'google-event', appointmentId],
    queryFn: ({ signal }) => reconciliationApi.googleEvent(organization.id, appointmentId!, signal),
    enabled: appointmentId !== null,
    refetchInterval: ({ state }) => (state.data?.pending ? SYNC_POLL_MS : false),
  })
}

export function useSimilarPatients(q: string, enabled: boolean) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.patients(organization.id), 'similar', q],
    queryFn: ({ signal }) => reconciliationApi.similarPatients(organization.id, q, signal),
    enabled,
    placeholderData: keepPreviousData,
  })
}

function useOrgMutation<V, R>(run: (orgId: string, variables: V) => Promise<R>, onSuccess?: (result: R) => void) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => run(organization.id, variables),
    onSuccess: (result) => onSuccess?.(result),
    // También al fallar: una respuesta perdida puede haberse guardado igual.
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.appointments(organization.id) }),
        client.invalidateQueries({ queryKey: orgKeys.calendar(organization.id) }),
        client.invalidateQueries({ queryKey: orgKeys.availability(organization.id) }),
      ]),
  })
}

export const useCompleteAppointment = () =>
  useOrgMutation((orgId, v: { id: string; body: Completion }) => reconciliationApi.complete(orgId, v.id, v.body), useSendToGoogle())

export const useUnlinkAppointment = () =>
  useOrgMutation((orgId, v: { id: string; version: number; serviceId?: string }) =>
    reconciliationApi.unlink(orgId, v.id, v.version, v.serviceId),
    useSendToGoogle(),
  )

export const useClassifyEvent = () =>
  useOrgMutation((orgId, v: { eventId: string; as: 'block' | 'appointment' | null }) =>
    reconciliationApi.classify(orgId, v.eventId, v.as),
  )

export function useSetAliases() {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (v: { serviceId: string; aliases: string[] }) =>
      reconciliationApi.setAliases(organization.id, v.serviceId, v.aliases),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.catalog(organization.id) }),
        client.invalidateQueries({ queryKey: weekKey(organization.id) }),
      ]),
  })
}
