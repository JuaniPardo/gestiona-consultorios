import type { OrganizationRole } from '@/core/auth/types'
import type { Instant } from '@/core/time'

export interface TeamMember {
  /** Membresía en esta institución, no la persona. */
  id: string
  name: string
  email: string
  roles: OrganizationRole[]
  status: 'active' | 'suspended'
  /** Quien mira la lista: no puede suspenderse. */
  isSelf: boolean
}

export interface TeamInvitation {
  id: string
  email: string
  roles: OrganizationRole[]
  expiresAt: Instant
}

export interface Team {
  members: TeamMember[]
  /** Sin aceptar, también las vencidas. */
  invitations: TeamInvitation[]
}
