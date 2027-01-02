import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { InvitationInput } from './schemas'
import type { Team, TeamInvitation, TeamMember } from './types'

export function useTeam() {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.team(organization.id),
    queryFn: ({ signal }) => request<Team>(`/organizations/${organization.id}/team`, { signal }),
    enabled: can('team.manage'),
  })
}

function useTeamChange<T, R>(change: (base: string, input: T) => Promise<R>) {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: T) => change(`/organizations/${organization.id}/team`, input),
    onSettled: () => client.invalidateQueries({ queryKey: orgKeys.team(organization.id) }),
  })
}

/** Repetirla reemplaza la anterior: un reintento nunca deja dos. */
export const useInvite = () =>
  useTeamChange((base, body: InvitationInput) => request<TeamInvitation>(`${base}/invitations`, { method: 'POST', body }))

export const useCancelInvitation = () =>
  useTeamChange((base, id: string) => request<void>(`${base}/invitations/${id}`, { method: 'DELETE' }))

export const useSetMemberStatus = () =>
  useTeamChange((base, { id, status }: Pick<TeamMember, 'id' | 'status'>) =>
    request<void>(`${base}/members/${id}`, { method: 'PATCH', body: { status } }))
