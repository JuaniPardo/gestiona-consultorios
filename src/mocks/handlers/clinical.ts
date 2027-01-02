import { http } from 'msw'
import { newId } from '@/core/ids'
import { nowInstant, today } from '@/core/time'
import { applyPlanChange, PlanRuleError } from '@/modules/clinical/domain/plan'
import { accessGrantSchema, initialSummarySchema, planRequestSchema } from '@/modules/clinical/schemas'
import type {
  AccessGrant,
  ClinicalRecord,
  InitialSummary,
  NoCareRelationshipDetails,
  PlanRevision,
} from '@/modules/clinical/types'
import { db } from '../db'
import { authorize, createOnce, exclusive, HttpProblem, parseBody, respond, respondWrite, type Access } from './http'
import { findPatient } from './patients'

type Request = Parameters<typeof authorize>[0]
type ClinicalPermission =
  | 'clinical_records.read' | 'clinical_records.write'
  | 'clinical_photos.read' | 'clinical_photos.write' | 'image_consents.manage'

/** El rol habilita; además hace falta ser profesional de la institución y que la paciente sea de ahí. */
async function authorizeDoctor(
  request: Request,
  params: Record<string, unknown>,
  permission: ClinicalPermission,
): Promise<Access & { patientId: string; professionalId: string }> {
  const access = await authorize(request, params.orgId, permission)
  const patient = await findPatient(access.organization.id, String(params.patientId))
  const { professionalId } = access.membership
  if (!professionalId) throw new HttpProblem('permission_denied', 'No tenés permiso para ver o hacer esto')
  return { ...access, patientId: patient.id, professionalId }
}

/** Relación asistencial: un turno propio no cancelado, una visita propia o una autorización explícita. */
async function hasCareRelationship(orgId: string, patientId: string, professionalId: string): Promise<boolean> {
  const key = [orgId, patientId]
  const appointments = await db.appointments.where('[organizationId+patientId]').equals(key).toArray()
  if (appointments.some((a) => a.professionalId === professionalId && a.attention !== 'cancelled')) return true
  const encounters = await db.encounters.where('[organizationId+patientId]').equals(key).toArray()
  if (encounters.some((e) => e.professionalId === professionalId)) return true
  const grants = await db.accessGrants.where('[organizationId+patientId]').equals(key).toArray()
  return grants.some((g) => g.professionalId === professionalId)
}

/** Rol, institución y relación asistencial. Lo usa todo recurso clínico, incluidas las fotos. */
export async function authorizeClinical(request: Request, params: Record<string, unknown>, permission: ClinicalPermission) {
  const access = await authorizeDoctor(request, params, permission)
  if (!(await hasCareRelationship(access.organization.id, access.patientId, access.professionalId))) {
    const details: NoCareRelationshipDetails = { reason: 'no_care_relationship' }
    throw new HttpProblem('permission_denied', 'Todavía no atendés a esta paciente', details)
  }
  return access
}

const planOf = (orgId: string, patientId: string): Promise<PlanRevision[]> =>
  db.planRevisions.where('[organizationId+patientId]').equals([orgId, patientId]).sortBy('revision')

async function recordOf(orgId: string, patientId: string): Promise<ClinicalRecord> {
  const key = [orgId, patientId]
  const [alerts, summaries, encounters, revisions, professionals, users] = await Promise.all([
    db.clinicalAlerts.where('[organizationId+patientId]').equals(key).toArray(),
    db.initialSummaries.where('[organizationId+patientId]').equals(key).toArray(),
    db.encounters.where('[organizationId+patientId]').equals(key).toArray(),
    planOf(orgId, patientId),
    db.professionals.where('organizationId').equals(orgId).toArray(),
    db.users.toArray(),
  ])
  const userName = (id: string) => users.find((u) => u.id === id)?.name ?? 'Sin dato'
  const summary = summaries[0]
  return {
    alerts,
    initialSummary: summary && { ...summary, authorName: userName(summary.authorId) },
    encounters: encounters
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .map((e) => ({ ...e, professionalName: professionals.find((p) => p.id === e.professionalId)?.name ?? 'Sin dato' })),
    planRevisions: revisions.map((r) => ({ ...r, authorName: userName(r.authorId) })),
  }
}

const PATIENT = '*/api/v1/organizations/:orgId/patients/:patientId'

export const clinicalHandlers = [
  http.get(`${PATIENT}/clinical-record`, ({ request, params }) =>
    respond(async () => {
      const { organization, patientId } = await authorizeClinical(request, params, 'clinical_records.read')
      return recordOf(organization.id, patientId)
    }),
  ),

  http.post(`${PATIENT}/plan-revisions`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, user } = await authorizeClinical(request, params, 'clinical_records.write')
      const { baseRevision, change } = await parseBody(request, planRequestSchema)
      return exclusive(() =>
        createOnce(organization.id, request, db.planRevisions, async (): Promise<PlanRevision> => {
          const current = (await planOf(organization.id, patientId)).at(-1)
          if ((current?.revision ?? 0) !== baseRevision) {
            throw new HttpProblem('version_mismatch', 'El plan cambió mientras lo editabas. Revisalo y volvé a intentar.', { current })
          }
          const encounters = await db.encounters
            .where('[organizationId+patientId]').equals([organization.id, patientId]).toArray()
          try {
            return {
              id: newId(), organizationId: organization.id, patientId, revision: baseRevision + 1,
              steps: applyPlanChange(current?.steps ?? [], change, { newId, encounters }),
              authorId: user.id, createdAt: nowInstant(),
            }
          } catch (error) {
            if (error instanceof PlanRuleError) throw new HttpProblem('validation', error.message)
            throw error
          }
        }),
      )
    }, 201),
  ),

  http.post(`${PATIENT}/initial-summary`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization, patientId, user } = await authorizeClinical(request, params, 'clinical_records.write')
      const input = await parseBody(request, initialSummarySchema)
      if (input.asOf > today(organization.timezone)) {
        throw new HttpProblem('validation', 'La fecha no puede ser futura', { fields: { asOf: 'No puede ser futura' } })
      }
      await exclusive(() =>
        createOnce(organization.id, request, db.initialSummaries, async (): Promise<InitialSummary> => {
          const existing = await db.initialSummaries
            .where('[organizationId+patientId]').equals([organization.id, patientId]).count()
          if (existing) throw new HttpProblem('validation', 'Esta paciente ya tiene un resumen inicial')
          return {
            id: newId(), organizationId: organization.id, patientId, ...input,
            authorId: user.id, recordedAt: nowInstant(),
          }
        }),
      )
    }),
  ),

  // Atención sin turno previo: la médica se habilita, con motivo y a su nombre.
  http.post(`${PATIENT}/access-grants`, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeDoctor(request, params, 'clinical_records.write')
      const { reason } = await parseBody(request, accessGrantSchema)
      await exclusive(() =>
        createOnce(access.organization.id, request, db.accessGrants, async (): Promise<AccessGrant> => ({
          id: newId(), organizationId: access.organization.id, patientId: access.patientId,
          professionalId: access.professionalId, reason, grantedBy: access.user.id, grantedAt: nowInstant(),
        })),
      )
    }),
  ),
]
