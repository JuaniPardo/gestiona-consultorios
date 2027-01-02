import type { Organization } from '@/core/organization/types'
import type { Instant } from '@/core/time'

/** Lo único que la administración general ve de un consultorio. */
export interface PlatformOrganization extends Pick<Organization, 'id' | 'slug' | 'name' | 'status'> {
  /** Titulares con acceso. */
  owners: { name: string; email: string }[]
  /** Sin aceptar, también vencida. Solo si nadie administra el consultorio todavía. */
  invitation?: { email: string; isDoctor: boolean; expiresAt: Instant }
}
