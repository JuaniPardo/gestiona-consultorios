import Dexie, { type EntityTable, type Table } from 'dexie'
import { CORVERA } from './seed/corvera'
import type { OrganizationRole, User } from '@/core/auth/types'
import type { Organization } from '@/core/organization/types'
import type { Appointment, CalendarEvent, CalendarSource } from '@/modules/agenda/types'
import type { Professional, Service } from '@/modules/catalog/types'
import type {
  AccessGrant,
  ClinicalAlert,
  Encounter,
  EncounterAmendment,
  EncounterDraft,
  InitialSummary,
  PlanRevision,
  ProcedureTemplate,
} from '@/modules/clinical/types'
import type { FollowUp } from '@/modules/followups/types'
import type { Patient } from '@/modules/patients/types'
import type { CaptureLink, ImageDecision, Photo, PhotoCopy } from '@/modules/photos/types'
import type { GoogleEvent } from '@/modules/reconciliation/types'

export interface MembershipRow {
  userId: string
  organizationId: string
  roles: OrganizationRole[]
  professionalId?: string
}

/** Fallos que se pueden provocar desde «Más» para ensayar errores. */
export interface DemoSettings {
  /** `reject`: no se guarda. `lost_response`: se guarda, pero la respuesta no llega. */
  nextWrite: 'ok' | 'reject' | 'lost_response'
  unavailableSourceIds: string[]
}

export const DEFAULT_SETTINGS: DemoSettings = { nextWrite: 'ok', unavailableSourceIds: [] }

interface MetaRow {
  key: string
  value: unknown
}

interface IdempotencyRow {
  key: string
  /** Contenido del primer pedido con esta clave. */
  content: string
  body: unknown
}

/** Qué decidió una persona sobre un evento suelto del calendario del consultorio. */
export interface EventClassificationRow {
  eventId: string
  organizationId: string
  as: 'block' | 'appointment'
  /** Evento tal como estaba, para poder deshacer. */
  event: CalendarEvent
  appointmentId?: string
}

/** Imágenes de una foto, aparte de sus datos: una lista nunca las arrastra. */
export interface PhotoFileRow {
  photoId: string
  organizationId: string
  /** SVG generado por código. La demo no guarda ninguna otra cosa. */
  original: string
  thumbnail: string
}

/** Base del prototipo. Vive en este navegador y solo admite datos ficticios. */
export class DemoDatabase extends Dexie {
  organizations!: EntityTable<Organization, 'id'>
  users!: EntityTable<User, 'id'>
  memberships!: Table<MembershipRow, [string, string]>
  professionals!: EntityTable<Professional, 'id'>
  services!: EntityTable<Service, 'id'>
  patients!: EntityTable<Patient, 'id'>
  appointments!: EntityTable<Appointment, 'id'>
  calendarSources!: EntityTable<CalendarSource, 'id'>
  calendarEvents!: EntityTable<CalendarEvent, 'id'>
  encounters!: EntityTable<Encounter, 'id'>
  initialSummaries!: EntityTable<InitialSummary, 'id'>
  clinicalAlerts!: EntityTable<ClinicalAlert, 'id'>
  planRevisions!: EntityTable<PlanRevision, 'id'>
  accessGrants!: EntityTable<AccessGrant, 'id'>
  encounterDrafts!: EntityTable<EncounterDraft, 'id'>
  encounterAmendments!: EntityTable<EncounterAmendment, 'id'>
  procedureTemplates!: EntityTable<ProcedureTemplate, 'id'>
  followUps!: EntityTable<FollowUp, 'id'>
  googleEvents!: EntityTable<GoogleEvent, 'id'>
  eventClassifications!: EntityTable<EventClassificationRow, 'eventId'>
  photos!: EntityTable<Photo, 'id'>
  photoFiles!: EntityTable<PhotoFileRow, 'photoId'>
  imageDecisions!: EntityTable<ImageDecision, 'id'>
  photoCopies!: EntityTable<PhotoCopy, 'id'>
  captureLinks!: EntityTable<CaptureLink, 'id'>
  idempotency!: EntityTable<IdempotencyRow, 'key'>
  meta!: EntityTable<MetaRow, 'key'>

  constructor() {
    super('gestiona-consultorios-demo')
    this.version(1).stores({
      organizations: 'id, slug',
      users: 'id',
      memberships: '[userId+organizationId], userId, organizationId',
      professionals: 'id, organizationId',
      services: 'id, organizationId',
      patients: 'id, organizationId',
      appointments: 'id, [organizationId+start], [organizationId+patientId]',
      calendarSources: 'id, organizationId',
      calendarEvents: 'id, [organizationId+start]',
      idempotency: 'key',
      meta: 'key',
    })
    this.version(2).stores({
      // `&`: la base misma impide dos eventos para un turno.
      googleEvents: 'id, organizationId, &appointmentId',
      eventClassifications: 'eventId, organizationId, appointmentId',
    })
    // Historia clínica.
    this.version(3).stores({
      encounters: 'id, [organizationId+patientId]',
      initialSummaries: 'id, [organizationId+patientId]',
      clinicalAlerts: 'id, [organizationId+patientId]',
      planRevisions: 'id, [organizationId+patientId]',
      accessGrants: 'id, [organizationId+patientId]',
    })
    // Registro de la consulta.
    this.version(4).stores({
      encounterDrafts: 'id, organizationId, [organizationId+patientId]',
      // `&`: la base misma impide dos correcciones con el mismo número.
      encounterAmendments: 'id, [organizationId+patientId], &[encounterId+number]',
      procedureTemplates: 'id, organizationId',
      followUps: 'id, organizationId, [organizationId+patientId]',
    })
    // Fotografías.
    this.version(5).stores({
      photos: 'id, [organizationId+patientId], encounterId',
      photoFiles: 'photoId, organizationId',
      imageDecisions: 'id, [organizationId+patientId]',
      photoCopies: 'id, [organizationId+patientId]',
      captureLinks: 'id, [organizationId+professionalId]',
    })
    // La historia y los pendientes pasan a ser módulos. Conserva lo que ya se haya probado.
    this.version(6)
      .stores({})
      .upgrade((tx) =>
        tx.table<Organization>('organizations').toCollection().modify((o) => {
          o.modules = [...new Set([...o.modules, 'follow_ups' as const, 'clinical' as const])]
        }),
      )
    // Nombre y logos de la Dra. Corvera, sin borrar lo que ya se haya probado.
    this.version(7)
      .stores({})
      .upgrade((tx) => tx.table<Organization>('organizations').update(CORVERA.id, { name: CORVERA.name, branding: CORVERA.branding }))
  }
}

export const db = new DemoDatabase()

export const getSettings = async (): Promise<DemoSettings> => ({
  ...DEFAULT_SETTINGS,
  ...((await db.meta.get('settings'))?.value as Partial<DemoSettings> | undefined),
})
