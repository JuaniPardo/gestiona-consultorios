import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { today } from '@/core/time'
import { accessGrantSchema, alertInputSchema, initialSummarySchema, planRequestSchema } from '@/modules/clinical/schemas'
import type { PlanRevision } from '@/modules/clinical/types'
import type { Permission } from '@/core/auth/permissions'
import {
  asDoctor, asTreatingDoctor, loadEncounters, loadPlan, loadRecord, lockPatient, retireAlert, revisePlan, type ClinicalAccess,
} from '../clinical'
import { audit, createOnce, forOrganization, parseBody, type Ctx, type Deps, type Env } from '../http'

/** Recurso de una paciente: exige nombrar el permiso y comprueba la relación asistencial. */
export const forPatient =
  (deps: Deps) =>
  (permission: Permission, handler: (access: ClinicalAccess, c: Ctx) => Promise<unknown>, status: 200 | 201 = 200) =>
    forOrganization(deps)(
      permission, async (access, c) => handler(await asTreatingDoctor(access, c.req.param('patientId') ?? ''), c), status,
    )

export function clinicalRoutes(deps: Deps) {
  const patient = forPatient(deps)
  const routes = new Hono<Env>()
  const base = '/patients/:patientId'

  routes.get(`${base}/clinical-record`, patient('clinical_records.read', (access) => loadRecord(access)))

  routes.post(`${base}/plan-revisions`, patient('clinical_records.write', async (access, c): Promise<PlanRevision> => {
    const { baseRevision, change, encounterId } = await parseBody(c, planRequestSchema)
    await lockPatient(access)
    const id = await createOnce(access, c, async () => {
      const current = (await loadPlan(access)).at(-1)
      if ((current?.revision ?? 0) !== baseRevision) {
        throw new HttpProblem('version_mismatch', 'El plan cambió mientras lo editabas. Revisalo y volvé a intentar.', { current })
      }
      const { open, closed } = await loadEncounters(access)
      if (encounterId && !open.some((e) => e.id === encounterId)) {
        throw new HttpProblem('validation', 'Esa consulta ya no está abierta. Actualizá la ficha.')
      }
      return revisePlan(access, current, [change], closed, encounterId)
    })
    const { authorName: _authorName, ...revision } = (await loadPlan(access, id))[0]!
    return revision
  }, 201))

  routes.post(`${base}/initial-summary`, patient('clinical_records.write', async (access, c) => {
    const input = await parseBody(c, initialSummarySchema)
    if (input.asOf > today(access.organization.timezone)) {
      throw new HttpProblem('validation', 'La fecha no puede ser futura', { fields: { asOf: 'No puede ser futura' } })
    }
    await lockPatient(access)
    await createOnce(access, c, async () => {
      const { rows } = await access.db.query<{ id: string }>(
        `INSERT INTO clinical.initial_summaries (organization_id, patient_id, content, as_of, source, author_id)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (organization_id, patient_id) DO NOTHING RETURNING id`,
        [access.organization.id, access.patientId, input.text, input.asOf, input.source, access.userId],
      )
      if (!rows[0]) throw new HttpProblem('validation', 'Esta paciente ya tiene un resumen inicial')
      await audit(access, 'clinical.summary.create', { type: 'patient', id: access.patientId })
      return rows[0].id
    })
  }))

  routes.post(`${base}/alerts`, patient('clinical_records.write', async (access, c) => {
    const { text } = await parseBody(c, alertInputSchema)
    await createOnce(access, c, async () => {
      const { rows } = await access.db.query<{ id: string }>(
        `INSERT INTO clinical.clinical_alerts (organization_id, patient_id, detail, recorded_by) VALUES ($1, $2, $3, $4) RETURNING id`,
        [access.organization.id, access.patientId, text, access.userId],
      )
      await audit(access, 'clinical.alerts.create', { type: 'clinical_alert', id: rows[0]!.id })
      return rows[0]!.id
    })
  }))

  // No se borra: queda quién la retiró y cuándo.
  routes.delete(`${base}/alerts/:alertId`, patient('clinical_records.write', (access, c) =>
    retireAlert(access, c.req.param('alertId') ?? ''),
  ))

  // Atención sin turno previo: la médica se habilita, con motivo y a su nombre.
  routes.post(`${base}/access-grants`, forOrganization(deps)('clinical_records.write', async (access, c) => {
    const doctor = await asDoctor(access, c.req.param('patientId') ?? '')
    const { reason } = await parseBody(c, accessGrantSchema)
    await createOnce(access, c, async () => {
      const { rows } = await access.db.query<{ id: string }>(
        `INSERT INTO clinical.access_grants (organization_id, patient_id, professional_id, basis, reason, granted_by)
         VALUES ($1, $2, $3, 'direct_care', $4, $5) RETURNING id`,
        [access.organization.id, doctor.patientId, doctor.professionalId, reason, access.userId],
      )
      // Sin el motivo: puede nombrar una situación clínica y la auditoría la lee otra persona.
      await audit(access, 'clinical.access.grant', { type: 'patient', id: doctor.patientId }, { basis: 'direct_care' })
      return rows[0]!.id
    })
  }))

  return routes
}
