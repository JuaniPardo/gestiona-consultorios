import { randomUUID } from 'node:crypto'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import { applyAmendments } from '@/modules/clinical/domain/encounter'
import { applyPlanChange, PlanRuleError } from '@/modules/clinical/domain/plan'
import type { PlanChange } from '@/modules/clinical/schemas'
import type {
  ClinicalRecord, Encounter, EncounterAmendment, EncounterContent, EncounterDraft, EncounterDraftContent, EncounterDraftView,
  EncounterOutcome, EncounterView, NoCareRelationshipDetails, PlanRevisionView, PlanStep,
} from '@/modules/clinical/types'
import type { Patient } from '@/modules/patients/types'
import type { Access } from './access'
import { isUuid } from './db'
import { listFollowUps } from './followUps'
import { audit } from './http'
import { getPatient } from './patients'

export type ClinicalAccess = Access & { patient: Patient; patientId: string; professionalId: string }

/** El rol habilita; además hace falta ser profesional de la institución y que la paciente sea de ahí. */
export async function asDoctor(access: Access, patientId: string): Promise<ClinicalAccess> {
  const patient = await getPatient(access, patientId)
  if (!access.professionalId) throw permissionDenied()
  return { ...access, patient, patientId: patient.id, professionalId: access.professionalId }
}

/**
 * Rol, institución y relación asistencial. Lo usa todo recurso clínico, incluidas las fotos.
 * La base aplica la misma regla por su cuenta: esto solo agrega un mensaje que se entiende.
 */
export async function asTreatingDoctor(access: Access, patientId: string): Promise<ClinicalAccess> {
  const doctor = await asDoctor(access, patientId)
  const { rows } = await access.db.query<{ ok: boolean }>('SELECT clinical.can_access_patient($1) AS ok', [doctor.patientId])
  if (!rows[0]?.ok) {
    const details: NoCareRelationshipDetails = { reason: 'no_care_relationship' }
    throw new HttpProblem('permission_denied', 'Todavía no atendés a esta paciente', details)
  }
  return doctor
}

/** Las escrituras clínicas de una misma paciente van de a una. No frena a la agenda. */
export async function lockPatient({ db, organization, patientId }: ClinicalAccess) {
  await db.query('SELECT 1 FROM patients WHERE organization_id = $1 AND id = $2 FOR NO KEY UPDATE', [organization.id, patientId])
}

/** Deja constancia de quién abrió qué. Una vez por hora: la pantalla relee sola. */
export const logRead = ({ db, requestId }: Access, action: string, type: string, id: string) =>
  db.query('SELECT clinical.log_read($1, $2, $3, $4)', [action, type, id, requestId])

// ---- Visitas

interface EncounterRow {
  id: string
  organization_id: string
  patient_id: string
  professional_id: string
  professional_name: string
  appointment_id: string | null
  occurred_at: Date
  outcome: EncounterOutcome['type'] | null
  outcome_note: string | null
  previous_attention: EncounterDraft['previousAttention'] | null
  draft_version: number
  closed_at: Date | null
  follow_up_id: string | null
}

interface VersionRow {
  id: string
  encounter_id: string
  version: number
  content: unknown
  author_id: string
  author_name: string
  amendment_reason: string | null
  saved_at: Date
}

const outcomeOf = (r: EncounterRow): EncounterOutcome | undefined => {
  if (!r.outcome) return undefined
  if (r.outcome === 'on_demand') return { type: 'on_demand', note: r.outcome_note ?? undefined }
  return { type: r.outcome, followUpId: r.follow_up_id! }
}

const baseOf = (r: EncounterRow) => ({
  id: r.id,
  organizationId: r.organization_id,
  patientId: r.patient_id,
  professionalId: r.professional_id,
  appointmentId: r.appointment_id ?? undefined,
  occurredAt: r.occurred_at.toISOString(),
})

export interface Encounters {
  /** De la más reciente a la más antigua, con sus correcciones aplicadas. */
  closed: EncounterView[]
  /** Sin cerrar, propias o de una colega. */
  open: EncounterDraftView[]
}

export async function loadEncounters({ db, organization, patientId }: ClinicalAccess, id?: string): Promise<Encounters> {
  const params = [organization.id, patientId, id ?? null]
  const { rows } = await db.query<EncounterRow>(
    `SELECT e.*, p.display_name AS professional_name,
       (SELECT f.id FROM follow_ups f WHERE f.organization_id = e.organization_id AND f.encounter_id = e.id LIMIT 1) AS follow_up_id
     FROM clinical.encounters e
     JOIN professionals p ON p.organization_id = e.organization_id AND p.id = e.professional_id
     WHERE e.organization_id = $1 AND e.patient_id = $2 AND ($3::uuid IS NULL OR e.id = $3)
     ORDER BY e.occurred_at DESC, e.id`,
    params,
  )
  const { rows: versions } = await db.query<VersionRow>(
    `SELECT v.id, v.encounter_id, v.version, v.content, v.author_id, u.full_name AS author_name, v.amendment_reason, v.saved_at
     FROM clinical.encounter_versions v JOIN users u ON u.id = v.author_id
     WHERE v.organization_id = $1 AND v.patient_id = $2 AND ($3::uuid IS NULL OR v.encounter_id = $3)
     ORDER BY v.version`,
    params,
  )
  const result: Encounters = { closed: [], open: [] }
  for (const row of rows) {
    const [first, ...corrections] = versions.filter((v) => v.encounter_id === row.id)
    if (!first) continue
    if (!row.closed_at) {
      result.open.push({
        ...baseOf(row), previousAttention: row.previous_attention ?? undefined, content: first.content as EncounterDraftContent,
        version: row.draft_version, savedAt: first.saved_at.toISOString(), professionalName: row.professional_name,
      })
      continue
    }
    const encounter: Encounter = {
      ...baseOf(row), closedAt: row.closed_at.toISOString(), ...(first.content as EncounterContent), outcome: outcomeOf(row),
    }
    const amendments = corrections.map((v): EncounterAmendment & { authorName: string } => ({
      id: v.id, organizationId: row.organization_id, patientId: row.patient_id, encounterId: row.id, number: v.version - 1,
      content: v.content as EncounterContent, reason: v.amendment_reason!, authorId: v.author_id, authorName: v.author_name,
      createdAt: v.saved_at.toISOString(),
    }))
    result.closed.push({ ...applyAmendments(encounter, amendments), professionalName: row.professional_name })
  }
  return result
}

// ---- Plan

export async function loadPlan({ db, organization, patientId }: ClinicalAccess, id?: string): Promise<PlanRevisionView[]> {
  const { rows } = await db.query<{
    id: string
    organization_id: string
    patient_id: string
    revision: number
    steps: PlanStep[]
    author_id: string
    author_name: string
    created_at: Date
    encounter_id: string | null
  }>(
    `SELECT r.*, u.full_name AS author_name FROM clinical.plan_revisions r JOIN users u ON u.id = r.author_id
     WHERE r.organization_id = $1 AND r.patient_id = $2 AND ($3::uuid IS NULL OR r.id = $3) ORDER BY r.revision`,
    [organization.id, patientId, id ?? null],
  )
  return rows.map((r) => ({
    id: r.id, organizationId: r.organization_id, patientId: r.patient_id, revision: r.revision, steps: r.steps,
    authorId: r.author_id, authorName: r.author_name, createdAt: r.created_at.toISOString(), encounterId: r.encounter_id ?? undefined,
  }))
}

/** Aplica uno o más cambios y guarda una revisión nueva. Llamar con la paciente retenida. */
export async function revisePlan(
  access: ClinicalAccess,
  current: PlanRevisionView | undefined,
  changes: PlanChange[],
  encounters: Pick<Encounter, 'id' | 'procedures'>[],
  encounterId?: string,
): Promise<string> {
  let steps = current?.steps ?? []
  try {
    for (const change of changes) steps = applyPlanChange(steps, change, { newId: randomUUID, encounters })
  } catch (error) {
    if (error instanceof PlanRuleError) throw new HttpProblem('validation', error.message)
    throw error
  }
  const revision = (current?.revision ?? 0) + 1
  const { rows } = await access.db.query<{ id: string }>(
    `INSERT INTO clinical.plan_revisions (organization_id, patient_id, revision, steps, encounter_id, author_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [access.organization.id, access.patientId, revision, JSON.stringify(steps), encounterId ?? null, access.userId],
  )
  await audit(access, 'clinical.plan.revise', { type: 'patient', id: access.patientId }, { revision })
  return rows[0]!.id
}

// ---- Ficha

export async function loadRecord(access: ClinicalAccess): Promise<ClinicalRecord> {
  const { db, organization, patientId } = access
  const alerts = await db.query<{ id: string; detail: string; recorded_at: Date }>(
    `SELECT id, detail, recorded_at FROM clinical.clinical_alerts
     WHERE organization_id = $1 AND patient_id = $2 AND retired_at IS NULL ORDER BY recorded_at, id`,
    [organization.id, patientId],
  )
  const summaries = await db.query<{
    id: string
    content: string
    as_of: string
    source: string
    author_id: string
    author_name: string
    recorded_at: Date
  }>(
    `SELECT s.id, s.content, s.as_of::text, s.source, s.author_id, u.full_name AS author_name, s.recorded_at
     FROM clinical.initial_summaries s JOIN users u ON u.id = s.author_id
     WHERE s.organization_id = $1 AND s.patient_id = $2`,
    [organization.id, patientId],
  )
  const { closed, open } = await loadEncounters(access)
  const planRevisions = await loadPlan(access)
  const followUps = await listFollowUps(access, { patientId })
  await logRead(access, 'clinical.record.read', 'patient', patientId)
  const owner = { organizationId: organization.id, patientId }
  const summary = summaries.rows[0]
  return {
    alerts: alerts.rows.map((a) => ({ id: a.id, ...owner, text: a.detail, recordedAt: a.recorded_at.toISOString() })),
    initialSummary: summary && {
      id: summary.id, ...owner, text: summary.content, asOf: summary.as_of, source: summary.source,
      authorId: summary.author_id, authorName: summary.author_name, recordedAt: summary.recorded_at.toISOString(),
    },
    encounters: closed,
    planRevisions,
    openEncounters: open,
    followUps,
  }
}

export async function retireAlert(access: ClinicalAccess, id: string) {
  const { db, organization, patientId, userId } = access
  const params = [organization.id, patientId, id]
  const { rows } = isUuid(id)
    ? await db.query<{ retired: boolean }>(
        `SELECT retired_at IS NOT NULL AS retired FROM clinical.clinical_alerts
         WHERE organization_id = $1 AND patient_id = $2 AND id = $3 FOR UPDATE`, params)
    : { rows: [] }
  if (!rows[0]) throw new HttpProblem('not_found', 'No encontramos esa alerta')
  if (rows[0].retired) return
  await db.query(
    `UPDATE clinical.clinical_alerts SET retired_at = now(), retired_by = $4
     WHERE organization_id = $1 AND patient_id = $2 AND id = $3`, [...params, userId])
  await audit(access, 'clinical.alerts.retire', { type: 'clinical_alert', id })
}
