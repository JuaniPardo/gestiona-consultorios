import type { Instant, LocalDate } from '@/core/time'

export const PHOTO_ZONES = [
  'full_face', 'upper_third', 'eyes', 'cheeks', 'lips', 'jawline', 'neck', 'body',
] as const
export type PhotoZone = (typeof PHOTO_ZONES)[number]

export const PHOTO_VIEWS = ['front', 'oblique_left', 'oblique_right', 'profile_left', 'profile_right'] as const
export type PhotoView = (typeof PHOTO_VIEWS)[number]

/** Registro de una toma. La imagen se pide aparte y nunca viaja en una lista. */
export interface Photo {
  id: string
  organizationId: string
  patientId: string
  encounterId: string
  zone: PhotoZone
  view: PhotoView
  takenAt: Instant
  takenBy: string
  /** Guardada por error. Se conserva la constancia, pero la imagen no se entrega más. */
  voided?: { at: Instant; by: string; reason: string }
}

/** Salidas fuera de la historia. Cada una necesita su propia autorización. */
export const IMAGE_USES = ['show_to_patients', 'social_media', 'teaching'] as const
export type ImageUse = (typeof IMAGE_USES)[number]

/** La documentación clínica registra su fundamento y no habilita ninguna salida. */
export type DecisionUse = ImageUse | 'clinical_documentation'

export type DecisionScope =
  /** Todas las de la paciente. `includesFuture: false` deja afuera las tomadas después de decidir. */
  | { kind: 'all'; includesFuture?: boolean }
  | { kind: 'encounter'; encounterId: string }
  | { kind: 'photos'; photoIds: string[] }

export type DecisionKind = 'granted' | 'rejected' | 'revoked'

/** Cada cambio agrega una fila. Nunca se corrige ni se borra la anterior. */
export interface ImageDecision {
  id: string
  organizationId: string
  patientId: string
  /** Orden dentro de la paciente: vale la última que alcanza a la foto. */
  sequence: number
  use: DecisionUse
  decision: DecisionKind
  scope: DecisionScope
  /** Respaldo: documento firmado, conversación, etc. */
  evidence: string
  /** Último día en que vale una autorización. */
  expiresOn?: LocalDate
  recordedBy: string
  recordedAt: Instant
}

export type UseState = 'unrecorded' | 'granted' | 'rejected' | 'revoked' | 'expired'

/** Constancia de cada copia que salió de la historia. */
export interface PhotoCopy {
  id: string
  organizationId: string
  patientId: string
  photoId: string
  use: ImageUse
  decisionId: string
  createdBy: string
  createdAt: Instant
}

/** Vinculación temporal entre la visita abierta en la MacBook y el celular. */
export interface CaptureLink {
  id: string
  organizationId: string
  patientId: string
  encounterId: string
  professionalId: string
  createdAt: Instant
  expiresAt: Instant
  /** Cuándo se corroboró en el celular que la paciente y la visita son las correctas. */
  confirmedAt?: Instant
  /** La médica abrió otra vinculación después: esta ya no recibe fotos. */
  replacedBy?: string
}

/** Permiso para subir una imagen directo al almacenamiento. Sirve una vez y por minutos. */
export interface PhotoUpload {
  id: string
  url: string
  expiresAt: Instant
}

/** Dirección de una imagen privada. Vence en segundos. */
export interface SignedUrl {
  url: string
  expiresAt: Instant
}

/** Lo que hace falta de una visita para ubicar sus fotos. */
export interface PhotoVisit {
  id: string
  occurredAt: Instant
  reason: string
  procedures: string[]
  /** Consulta sin cerrar. */
  open: boolean
}

export interface PhotoRecord {
  /** De la más reciente a la más antigua, igual que las fotos. */
  visits: PhotoVisit[]
  photos: (Photo & { authorName: string })[]
  voidedPhotos: (Omit<Photo, 'voided'> & { voided: { at: Instant; reason: string; authorName: string } })[]
  /** De la primera a la vigente. */
  decisions: (ImageDecision & { authorName: string })[]
  copies: (PhotoCopy & { authorName: string })[]
}

export interface CaptureSession {
  link: CaptureLink
  patientName: string
  visit: PhotoVisit
  /** Recibidas en esa visita, sin importar desde qué vinculación. */
  photos: Photo[]
}

/** `details` de un `permission_denied` al pedir una copia. */
export interface UseBlockedDetails {
  reason: 'image_use_not_authorized'
  state: UseState
}

/** `details` de un `validation` al enviar una foto. */
export interface CaptureBlockedDetails {
  reason: 'link_expired' | 'link_replaced' | 'link_unconfirmed'
}
