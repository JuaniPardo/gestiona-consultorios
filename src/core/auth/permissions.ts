import type { OrganizationRole, PlatformRole } from './types'

export type Permission =
  | 'appointments.read'
  | 'appointments.write'
  | 'appointments.reconcile'
  | 'patients.read'
  | 'patients.write'
  | 'contact.manage'
  | 'follow_ups.coordinate'
  | 'clinical_records.read'
  | 'clinical_records.write'
  | 'clinical_photos.read'
  | 'clinical_photos.write'
  | 'image_consents.manage'
  | 'team.manage'
  | 'branding.manage'
  | 'connections.manage'
  | 'payments.create'
  | 'finances.read'

export type PlatformPermission = 'platform.organizations.manage' | 'platform.modules.manage'

const SCHEDULING: Permission[] = [
  'appointments.read',
  'appointments.write',
  'appointments.reconcile',
  'patients.read',
  'patients.write',
  'contact.manage',
  'follow_ups.coordinate',
]

/** Matriz fija de la sección 13 de la guía. Denegar por defecto. */
const ROLE_PERMISSIONS: Record<OrganizationRole, Permission[]> = {
  OWNER: [...SCHEDULING, 'team.manage', 'branding.manage', 'connections.manage', 'payments.create', 'finances.read'],
  DOCTOR: [
    ...SCHEDULING, 'clinical_records.read', 'clinical_records.write',
    'clinical_photos.read', 'clinical_photos.write', 'image_consents.manage',
  ],
  RECEPTIONIST: SCHEDULING,
}

const PLATFORM_PERMISSIONS: Record<PlatformRole, PlatformPermission[]> = {
  SUPER_ADMIN: ['platform.organizations.manage', 'platform.modules.manage'],
}

/** Los roles de una misma organización suman. Un rol de plataforma no agrega nada acá. */
export const hasPermission = (roles: readonly OrganizationRole[], permission: Permission): boolean =>
  roles.some((role) => ROLE_PERMISSIONS[role]?.includes(permission) ?? false)

export const hasPlatformPermission = (role: PlatformRole | undefined, permission: PlatformPermission): boolean =>
  role !== undefined && PLATFORM_PERMISSIONS[role].includes(permission)

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  OWNER: 'Titular',
  DOCTOR: 'Médica',
  RECEPTIONIST: 'Recepción',
}
