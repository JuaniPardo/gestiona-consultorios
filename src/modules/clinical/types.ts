import type { Instant, LocalDate } from '@/core/time'
import type { AttentionStatus } from '@/modules/agenda/types'
import type { FollowUpView } from '@/modules/followups/types'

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

/** Lo que se escribe en una visita. Es lo único que una enmienda puede corregir. */
export interface EncounterContent {
  reason: string
  objective?: string
  evaluation?: string
  /** Lo que se hizo de verdad en la visita. Vacío si solo se conversó. */
  procedures: Procedure[]
  indications?: string
}

/** HC-04. Agendar y dejar seguimiento quedan unidos a un pendiente; a demanda, no. */
export type EncounterOutcome =
  | { type: 'scheduled' | 'follow_up'; followUpId: string }
  | { type: 'on_demand'; note?: string }

/** Visita cerrada. Puede no tener turno previo. Nunca se modifica: se corrige con una enmienda. */
export interface Encounter extends EncounterContent {
  id: string
  organizationId: string
  patientId: string
  professionalId: string
  appointmentId?: string
  occurredAt: Instant
  closedAt: Instant
  /** Ausente en las visitas de ejemplo anteriores a esta función. */
  outcome?: EncounterOutcome
}

/** Corrección de una visita cerrada. Guarda el contenido completo; el original queda en la visita. */
export interface EncounterAmendment {
  id: string
  organizationId: string
  patientId: string
  encounterId: string
  /** 1 para la primera corrección. */
  number: number
  content: EncounterContent
  reason: string
  authorId: string
  createdAt: Instant
}

export interface DraftProduct {
  id: string
  name: string
  /** Como se escribió: «0,5». Se convierte al cerrar. */
  amount: string
  unit: string
  lot: string
  /** Lo usado en la visita que se copió. Solo orienta, nunca se carga solo. */
  previousAmount?: string
}

export interface DraftProcedure {
  id: string
  serviceId?: string
  name: string
  /** Zonas para elegir. Ninguna cuenta como tratada hasta marcarla. */
  zoneOptions: string[]
  zones: string[]
  products: DraftProduct[]
  /** Visita de la que se copió la estructura. Exige `reviewed` para cerrar. */
  copiedFrom?: Instant
  reviewed: boolean
}

export interface EncounterDraftContent {
  reason: string
  objective: string
  evaluation: string
  procedures: DraftProcedure[]
  indications: string
}

/** Consulta abierta. Al cerrarla, la visita conserva este mismo id. */
export interface EncounterDraft {
  id: string
  organizationId: string
  patientId: string
  professionalId: string
  appointmentId?: string
  /** Estado del turno antes de empezar, para devolverlo si se descarta. */
  previousAttention?: AttentionStatus
  occurredAt: Instant
  content: EncounterDraftContent
  version: number
  savedAt: Instant
}

/** Estructura reutilizable por procedimiento. No lleva cantidades: son de cada sesión. */
export interface ProcedureTemplate {
  id: string
  organizationId: string
  serviceId?: string
  name: string
  zones: string[]
  products: { name: string; unit: string }[]
  indications?: string
  version: number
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
  /** Ya no corresponde. Se conserva quién y cuándo la retiró. */
  retiredAt?: Instant
  retiredBy?: string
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
  /** Contenido al cerrar. Solo si hubo correcciones. */
  original?: EncounterContent
  /** De la primera a la última. La visita muestra siempre la versión vigente. */
  amendments: (EncounterAmendment & { authorName: string })[]
}

export interface EncounterDraftView extends EncounterDraft {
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
  /** Consultas sin cerrar, propias o de una colega. */
  openEncounters: EncounterDraftView[]
  followUps: FollowUpView[]
}

/** `details` de un `permission_denied` cuando el rol alcanza pero falta la relación asistencial. */
export interface NoCareRelationshipDetails {
  reason: 'no_care_relationship'
}
