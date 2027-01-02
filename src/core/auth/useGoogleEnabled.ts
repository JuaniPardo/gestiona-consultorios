import { useQuery } from '@tanstack/react-query'
import { request } from '../http/client'

/** Si el ingreso con Google está activado. `undefined` mientras no se sabe. */
export const useGoogleEnabled = (): boolean | undefined =>
  useQuery({
    queryKey: ['auth-options'],
    queryFn: ({ signal }) => request<{ google: boolean }>('/auth/options', { signal }),
  }).data?.google
