import { useQuery, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { createContext, use, useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { authToken, isApiError, request, TOKEN_KEY } from '../http/client'
import type { Organization } from '../organization/types'
import { hasPermission, type Permission } from './permissions'
import type { Membership, Session } from './types'

interface SessionContextValue {
  session: Session | null
  isLoading: boolean
  error: unknown
  signIn: (userId: string) => Promise<Session>
  signOut: () => void
  retry: () => void
}

const SessionContext = createContext<SessionContextValue | null>(null)

const SESSION_KEY = ['session']

const isPrivate = (query: Query) => query.queryKey[0] === 'org' || query.queryKey[0] === 'platform'

/** Descarta todo lo leído con la cuenta anterior y deja puesta la nueva. */
function replaceSession(client: QueryClient, session: Session | null) {
  client.setQueryData(SESSION_KEY, session)
  client.removeQueries({ predicate: isPrivate })
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const { data, isPending, error, refetch } = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<Session | null> => {
      if (!authToken.get()) return null
      try {
        return await request<Session>('/session')
      } catch (e) {
        if (!isApiError(e, 'unauthenticated')) throw e
        authToken.clear()
        return null
      }
    },
    staleTime: Infinity,
  })

  // Otra pestaña entró con otra cuenta: los pedidos ya salen a su nombre, así que
  // no puede quedar a la vista nada de la anterior.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== TOKEN_KEY && event.key !== null) return
      void client.resetQueries({ queryKey: SESSION_KEY })
      client.removeQueries({ predicate: isPrivate })
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [client])

  const signIn = useCallback(
    async (userId: string) => {
      const result = await request<{ token: string; session: Session }>('/session', {
        method: 'POST',
        body: { userId },
      })
      authToken.set(result.token)
      replaceSession(client, result.session)
      return result.session
    },
    [client],
  )

  const signOut = useCallback(() => {
    authToken.clear()
    replaceSession(client, null)
  }, [client])

  const value = useMemo(
    () => ({ session: data ?? null, isLoading: isPending, error, signIn, signOut, retry: () => void refetch() }),
    [data, isPending, error, signIn, signOut, refetch],
  )
  return <SessionContext value={value}>{children}</SessionContext>
}

export function useSession(): SessionContextValue {
  const value = use(SessionContext)
  if (!value) throw new Error('useSession se usa dentro de SessionProvider')
  return value
}

/** Pertenencia activa según la dirección (`/o/:orgSlug/…`), si existe. */
export function useActiveMembership(): Membership | null {
  const { session } = useSession()
  const { orgSlug } = useParams()
  return session?.memberships.find((m) => m.organization.slug === orgSlug) ?? null
}

export interface OrganizationContext {
  organization: Organization
  membership: Membership
  session: Session
  can: (permission: Permission) => boolean
  /** Clave para borradores: nunca se comparten entre cuentas ni instituciones. */
  draftKey: (name: string) => string
}

/** Para pantallas dentro de una organización. El layout garantiza que exista. */
export function useOrganization(): OrganizationContext {
  const { session } = useSession()
  const membership = useActiveMembership()
  if (!session || !membership) throw new Error('useOrganization se usa dentro de una organización')
  return useMemo(
    () => ({
      organization: membership.organization,
      membership,
      session,
      can: (permission) => hasPermission(membership.roles, permission),
      draftKey: (name) => `${session.user.id}:${membership.organization.id}:${name}`,
    }),
    [membership, session],
  )
}
