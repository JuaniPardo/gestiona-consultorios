import type { Instant, LocalDate } from '@/core/time'

export interface ProductUse {
  name: string
  amount: number
  unit: string
  /** Opcional: «lotes si corresponden». */
  lot?: string
}

export interface Procedure {
  /** Servicio del catálogo, para filtrar. El nombre queda como se registró. */
  serviceId?: string
  name: string
  zones: string[]
  products: ProductUse[]
}

/** Visita cerrada. Puede no tener turno previo. */
export interface Encounter {
  id: string
  organizationId: string
  patientId: string
  professionalId: string
  appointmentId?: string
  occurredAt: Instant
  closedAt: Instant
  reason: string
  objective?: string
  evaluation?: string
  /** Lo que se hizo de verdad en la visita. Vacío si solo se conversó. */
  procedures: Procedure[]
  indications?: string
}

/** Resumen de la etapa anterior al sistema. Siempre con fecha y procedencia. */
export interface InitialSummary {
  id: string
  organizationId: string
  patientId: string
  text: string
  asOf: LocalDate
  source: string
  authorId: string
  recordedAt: Instant
}

export interface ClinicalAlert {
  id: string
  organizationId: string
  patientId: string
  text: string
  recordedAt: Instant
}

/** HC-03. Conversar, acordar y realizar son hechos distintos y ninguno implica al otro. */
export type PlanStepStatus = 'discussed' | 'agreed' | 'done'

export interface PlanStep {
  id: string
  title: string
  status: PlanStepStatus
  /** Plazo en palabras: «en 4 meses». No reserva ni crea un pendiente. */
  timeframe?: string
  note?: string
  /** Visita donde se realizó. Obligatoria si `status` es `done`, ausente si no. */
  encounterId?: string
}

/** Cada cambio guarda el plan completo en una fila nueva. Nunca se pisa la anterior. */
export interface PlanRevision {
  id: string
  organizationId: string
  patientId: string
  revision: number
  steps: PlanStep[]
  authorId: string
  createdAt: Instant
  /** Visita en la que se decidió el cambio, si fue en una. */
  encounterId?: string
}

/** Autorización explícita para ver a una paciente sin turno previo. */
export interface AccessGrant {
  id: string
  organizationId: string
  patientId: string
  professionalId: string
  reason: string
  grantedBy: string
  grantedAt: Instant
}

export interface EncounterView extends Encounter {
  professionalName: string
}

export interface PlanRevisionView extends PlanRevision {
  authorName: string
}

export interface ClinicalRecord {
  alerts: ClinicalAlert[]
  initialSummary?: InitialSummary & { authorName: string }
  /** De la más reciente a la más antigua. */
  encounters: EncounterView[]
  /** De la primera a la vigente. */
  planRevisions: PlanRevisionView[]
}

/** `details` de un `permission_denied` cuando el rol alcanza pero falta la relación asistencial. */
export interface NoCareRelationshipDetails {
  reason: 'no_care_relationship'
}
