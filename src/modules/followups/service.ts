import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOrganization } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { orgKeys } from '@/core/http/queryKeys'
import type { FollowUpAction } from './schemas'
import type { Assignee, FollowUpView } from './types'

export const followUpsApi = {
  list: (orgId: string, signal?: AbortSignal) => request<FollowUpView[]>(`/organizations/${orgId}/follow-ups`, { signal }),
  assignees: (orgId: string, signal?: AbortSignal) =>
    request<Assignee[]>(`/organizations/${orgId}/follow-up-assignees`, { signal }),
  act: (orgId: string, id: string, body: FollowUpAction) =>
    request<FollowUpView>(`/organizations/${orgId}/follow-ups/${id}`, { method: 'PATCH', body }),
}

/** Sin los resueltos. Incluye los que ya tienen turno. */
export function useFollowUps() {
  const { organization, can } = useOrganization()
  return useQuery({
    queryKey: orgKeys.followUps(organization.id),
    queryFn: ({ signal }) => followUpsApi.list(organization.id, signal),
    enabled: can('follow_ups.coordinate'),
  })
}

export function useAssignees() {
  const { organization } = useOrganization()
  return useQuery({
    queryKey: [...orgKeys.followUps(organization.id), 'assignees'],
    queryFn: ({ signal }) => followUpsApi.assignees(organization.id, signal),
  })
}

export function useFollowUpAction() {
  const { organization } = useOrganization()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; patientId: string; action: FollowUpAction }) => followUpsApi.act(organization.id, v.id, v.action),
    onSettled: (_data, _error, { patientId }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: orgKeys.followUps(organization.id) }),
        client.invalidateQueries({ queryKey: orgKeys.clinical(organization.id, patientId) }),
      ]),
  })
}
