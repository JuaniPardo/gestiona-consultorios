import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import { IS_DEMO } from '@/core/mode'
import { CALENDAR_RETURN_PATH } from './schemas'
import type { CalendarConnectionView, CalendarProfile } from './types'

const pathOf = (orgId: string) => `/organizations/${orgId}/calendar-connection`

export function useCalendarConnection() {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.calendarConnection(organization.id),
    queryFn: ({ signal }) => request<CalendarConnectionView>(pathOf(organization.id), { signal }),
    // La demo tiene su propio Google simulado.
    enabled: !IS_DEMO && can('connections.manage'),
  })
}

/** Lleva a la pantalla de Google. La app se abre de nuevo al volver. */
export function useStartConnection() {
  const { organization } = useOrganization()
  return useMutation({
    mutationFn: (profile: CalendarProfile) =>
      request<{ url: string }>(`${pathOf(organization.id)}/start`, {
        method: 'POST', body: { returnTo: window.location.origin + CALENDAR_RETURN_PATH, profile },
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  })
}

function useConnectionChange<T, R>(change: (path: string, input: T) => Promise<R>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: T) => change(pathOf(organization.id), input),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.calendarConnection(organization.id) }),
        client.invalidateQueries({ queryKey: orgKeys.appointments(organization.id) }),
      ]),
  })
}

export const useFinishConnection = () =>
  useConnectionChange((path, body: { code: string; state: string }) => request<CalendarConnectionView>(path, { method: 'POST', body }))
export const useSetProfile = () =>
  useConnectionChange((path, profile: CalendarProfile) => request<CalendarConnectionView>(path, { method: 'PATCH', body: { profile } }))
export const useDisconnect = () => useConnectionChange<void, void>((path) => request(path, { method: 'DELETE' }))
export const useSyncNow = () => useConnectionChange<void, void>((path) => request(`${path}/sync`, { method: 'POST' }))
