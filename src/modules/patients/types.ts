import type { Instant } from '@/core/time'

/** Ficha administrativa. Lo clínico vive aparte y tiene otros permisos. */
export interface Patient {
  id: string
  organizationId: string
  firstName: string
  lastName?: string
  phone?: string
  email?: string
  administrativeNote?: string
  /** Foto de perfil vigente. Cambia con cada foto nueva; la imagen se pide aparte. */
  avatarId?: string
  createdAt: Instant
  updatedAt: Instant
  version: number
}

export interface PatientAvatar {
  id: string
  /** Miniatura lista para mostrar, como dirección `data:`. */
  image: string
}

export type DuplicateReason = 'same_phone' | 'same_name'

export interface DuplicateCandidate {
  patient: Patient
  reason: DuplicateReason
}

export const patientName = (p: Pick<Patient, 'firstName' | 'lastName'>): string =>
  [p.firstName, p.lastName].filter(Boolean).join(' ')
