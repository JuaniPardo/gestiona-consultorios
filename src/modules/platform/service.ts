import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from '@/core/http/client'
import type { NewOrganizationInput, OwnerInvitationInput } from './schemas'
import type { PlatformOrganization } from './types'

const PATH = '/platform/organizations'
const KEY = ['platform', 'organizations']

export const usePlatformOrganizations = (enabled: boolean) =>
  useQuery({ queryKey: KEY, queryFn: ({ signal }) => request<PlatformOrganization[]>(PATH, { signal }), enabled })

function usePlatformChange<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    // También si falla: puede haberse guardado y perdido la respuesta.
    onSettled: () => {
      // La cuenta puede pertenecer a ese consultorio: su sesión también cambia.
      void client.invalidateQueries({ queryKey: ['session'] })
      return client.invalidateQueries({ queryKey: KEY })
    },
  })
}

export const useCreateOrganization = () =>
  usePlatformChange((body: NewOrganizationInput) => request<PlatformOrganization>(PATH, { method: 'POST', body }))

export const useInviteOwner = (id: string) =>
  usePlatformChange((body: OwnerInvitationInput) => request<void>(`${PATH}/${id}/owner-invitation`, { method: 'PUT', body }))

export const useSetOrganizationStatus = (id: string) =>
  usePlatformChange((status: PlatformOrganization['status']) => request<void>(`${PATH}/${id}`, { method: 'PATCH', body: { status } }))
