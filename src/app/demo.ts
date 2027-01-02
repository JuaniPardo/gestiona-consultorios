import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clearDrafts } from '@/core/drafts'
import { request } from '@/core/http/client'
import type { Branding } from '@/core/organization/types'

/** Controles que solo existen en el prototipo. */
export interface DemoAccount {
  userId: string
  name: string
  role: string
  description: string
}

export interface DemoAccess {
  /** Marca de la pantalla de acceso. */
  branding: Branding
  accounts: DemoAccount[]
}

export interface DemoSettingsView {
  nextWrite: 'ok' | 'reject' | 'lost_response'
  unavailableSourceIds: string[]
}

export const useDemoAccess = () =>
  useQuery({ queryKey: ['demo', 'access'], queryFn: () => request<DemoAccess>('/demo/access'), staleTime: Infinity })

export const useDemoSettings = () =>
  useQuery({ queryKey: ['demo', 'settings'], queryFn: () => request<DemoSettingsView>('/demo/settings') })

export function useUpdateDemoSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<DemoSettingsView>) =>
      request<DemoSettingsView>('/demo/settings', { method: 'PATCH', body: patch }),
    onSuccess: () => client.invalidateQueries(),
  })
}

export function useResetDemo() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => request<void>('/demo/reset', { method: 'POST' }),
    onSuccess: () => {
      clearDrafts()
      return client.invalidateQueries()
    },
  })
}
