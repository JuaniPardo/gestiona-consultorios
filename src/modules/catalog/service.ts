import { useQuery } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { Professional, Service } from './types'

const CATALOG_STALE_MS = 5 * 60_000

export function useProfessionals() {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.catalog(organization.id), 'professionals'],
    queryFn: ({ signal }) => request<Professional[]>(`/organizations/${organization.id}/professionals`, { signal }),
    staleTime: CATALOG_STALE_MS,
  })
}

export function useServices() {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.catalog(organization.id), 'services'],
    queryFn: ({ signal }) => request<Service[]>(`/organizations/${organization.id}/services`, { signal }),
    staleTime: CATALOG_STALE_MS,
  })
}
