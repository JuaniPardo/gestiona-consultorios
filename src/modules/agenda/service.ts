import { keepPreviousData, onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { ApiError, request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import { IS_DEMO } from '@/core/mode'
import type { Instant } from '@/core/time'
import type { AppointmentInput, AppointmentPatch } from './schemas'
import type { AgendaCalendar, AppointmentView, AvailabilityQuery, AvailabilityResult } from './types'

export interface AppointmentFilter {
  from: Instant
  to: Instant
  professionalId?: string
  patientId?: string
  includeCancelled?: boolean
}

export const agendaApi = {
  list: (orgId: string, filter: AppointmentFilter, signal?: AbortSignal) =>
    request<AppointmentView[]>(`/organizations/${orgId}/appointments`, { query: { ...filter }, signal }),
  create: (orgId: string, input: AppointmentInput, idempotencyKey: string) =>
    request<AppointmentView>(`/organizations/${orgId}/appointments`, { method: 'POST', body: input, idempotencyKey }),
  update: (orgId: string, id: string, patch: AppointmentPatch) =>
    request<AppointmentView>(`/organizations/${orgId}/appointments/${id}`, { method: 'PATCH', body: patch }),
  calendar: (orgId: string, range: { from: Instant; to: Instant }, signal?: AbortSignal) =>
    request<AgendaCalendar>(`/organizations/${orgId}/calendar-events`, { query: range, signal }),
  availability: (orgId: string, query: AvailabilityQuery, signal?: AbortSignal) =>
    request<AvailabilityResult>(`/organizations/${orgId}/availability`, { query: { ...query }, signal }),
}

/** Lo que agenda otra persona aparece solo. En la demo no hay nadie más. */
const TEAM_REFRESH_MS = IS_DEMO ? false : 10_000

export function useAppointments(filter: AppointmentFilter, options: { enabled?: boolean } = {}) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.appointments(organization.id), filter],
    queryFn: ({ signal }) => agendaApi.list(organization.id, filter, signal),
    enabled: options.enabled ?? true,
    refetchInterval: TEAM_REFRESH_MS,
  })
}

export function useCalendarEvents(range: { from: Instant; to: Instant }) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.calendar(organization.id), range],
    queryFn: ({ signal }) => agendaApi.calendar(organization.id, range, signal),
  })
}

export function useAvailability(query: AvailabilityQuery | null) {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.availability(organization.id), query],
    queryFn: ({ signal }) => agendaApi.availability(organization.id, query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  })
}

/** Actualización a pedido. Falla si algo de lo que se ve no se pudo traer. */
export function useRefreshAgenda() {
  const { organization } = useOrganization()
  const exchange = useExchangeWithGoogle()
  const client = useQueryClient()
  return async () => {
    // Sin conexión, las consultas quedan en pausa y parecerían haber terminado bien.
    if (!onlineManager.isOnline()) throw new ApiError(0, { code: 'network', message: 'No hay conexión.' })
    exchange()
    await Promise.all(
      [orgKeys.appointments, orgKeys.calendar, orgKeys.availability].map((key) =>
        client.invalidateQueries({ queryKey: key(organization.id) }, { throwOnError: true }),
      ),
    )
  }
}

/**
 * Trae lo nuevo de Google y envía lo pendiente, sin hacer esperar a nadie. Si falla no se avisa acá: cada turno muestra
 * su estado y el servidor lo reintenta cada pocos minutos.
 */
export function useExchangeWithGoogle() {
  const { organization, can } = useOrganization()
  const client = useQueryClient()
  const { id } = organization
  const allowed = !IS_DEMO && can('appointments.write')
  return useCallback(() => {
    if (!allowed) return
    void request<void>(`/organizations/${id}/calendar-connection/sync`, { method: 'POST' })
      .then(() => Promise.all([orgKeys.appointments, orgKeys.calendar, orgKeys.availability].map((key) => client.invalidateQueries({ queryKey: key(id) }))))
      .catch(() => undefined)
  }, [allowed, id, client])
}

/** Después de guardar, si el turno va a Google. */
export function useSendToGoogle() {
  const exchange = useExchangeWithGoogle()
  return (saved: Pick<AppointmentView, 'sync'> | undefined) => {
    if (saved?.sync === 'pending') exchange()
  }
}

/** Google y la app no coinciden: queda lo que eligió la persona. */
export function useResolveGoogleReview() {
  const { organization } = useOrganization()
  const invalidate = useAgendaInvalidation()
  const exchange = useExchangeWithGoogle()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; version: number; keep: 'app' | 'google' }) =>
      request<AppointmentView>(`/organizations/${organization.id}/appointments/${id}/google-review`, { method: 'POST', body }),
    onSuccess: exchange,
    onSettled: invalidate,
  })
}

function useAgendaInvalidation() {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: orgKeys.appointments(organization.id) }),
      client.invalidateQueries({ queryKey: orgKeys.availability(organization.id) }),
      // Agendar o cancelar cambia los pendientes vinculados, también los que muestra la ficha.
      client.invalidateQueries({ queryKey: orgKeys.followUps(organization.id) }),
      client.invalidateQueries({ queryKey: ['org', organization.id, 'clinical'] }),
    ])
}

export function useCreateAppointment() {
  const { organization } = useOrganization()
  const invalidate = useAgendaInvalidation()
  const sendToGoogle = useSendToGoogle()
  return useMutation({
    mutationFn: (v: { input: AppointmentInput; idempotencyKey: string }) =>
      agendaApi.create(organization.id, v.input, v.idempotencyKey),
    onSuccess: sendToGoogle,
    onSettled: invalidate,
  })
}

export function useUpdateAppointment() {
  const { organization } = useOrganization()
  const invalidate = useAgendaInvalidation()
  const sendToGoogle = useSendToGoogle()
  return useMutation({
    mutationFn: (v: { id: string; patch: AppointmentPatch }) => agendaApi.update(organization.id, v.id, v.patch),
    onSuccess: sendToGoogle,
    onSettled: invalidate,
  })
}
