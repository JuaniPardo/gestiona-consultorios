import type { Organization } from '../organization/types'

export type PlatformRole = 'SUPER_ADMIN'

/** Roles con permisos asignados en esta versión. */
export type OrganizationRole = 'OWNER' | 'DOCTOR' | 'RECEPTIONIST'

/** Reservados por la guía: no se asignan ni conceden permisos todavía. */
export type ReservedRole = 'SUPPORT' | 'MANAGER' | 'ASSISTANT' | 'COSMETOLOGIST' | 'ACCOUNTANT' | 'MARKETING'

export interface User {
  id: string
  name: string
  platformRole?: PlatformRole
}

export interface Membership {
  organization: Organization
  roles: OrganizationRole[]
  /** Presente si la persona atiende pacientes en esta organización. */
  professionalId?: string
}

export interface Session {
  user: User
  memberships: Membership[]
}
