/** Toda clave de caché empieza por la organización: invalidar y separar es trivial. */
export const orgKeys = {
  all: (orgId: string) => ['org', orgId] as const,
  appointments: (orgId: string) => ['org', orgId, 'appointments'] as const,
  availability: (orgId: string) => ['org', orgId, 'availability'] as const,
  calendar: (orgId: string) => ['org', orgId, 'calendar'] as const,
  patients: (orgId: string) => ['org', orgId, 'patients'] as const,
  avatar: (orgId: string, avatarId: string) => ['org', orgId, 'avatars', avatarId] as const,
  clinical: (orgId: string, patientId: string) => ['org', orgId, 'clinical', patientId] as const,
  templates: (orgId: string) => ['org', orgId, 'templates'] as const,
  followUps: (orgId: string) => ['org', orgId, 'follow-ups'] as const,
  openEncounters: (orgId: string) => ['org', orgId, 'open-encounters'] as const,
  allPhotos: (orgId: string) => ['org', orgId, 'photos'] as const,
  photos: (orgId: string, patientId: string) => ['org', orgId, 'photos', patientId] as const,
  photoFile: (orgId: string, photoId: string, size: string) => ['org', orgId, 'photo-file', photoId, size] as const,
  capture: (orgId: string, linkId: string) => ['org', orgId, 'capture', linkId] as const,
  catalog: (orgId: string) => ['org', orgId, 'catalog'] as const,
  team: (orgId: string) => ['org', orgId, 'team'] as const,
}
