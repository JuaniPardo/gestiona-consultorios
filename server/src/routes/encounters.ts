import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { amendEncounterSchema, closeEncounterSchema, saveDraftSchema, startEncounterSchema, templateInputSchema } from '@/modules/clinical/schemas'
import type { ProcedureTemplate } from '@/modules/clinical/types'
import type { Access } from '../access'
import { assertService } from '../appointments'
import { lockPatient } from '../clinical'
import { isUuid } from '../db'
import { closeEncounter, discardDraft, getAmendment, insertAmendment, saveDraft, startEncounter } from '../encounters'
import { audit, createOnce, forOrganization, parseBody, type Ctx, type Deps, type Env } from '../http'
import { forPatient } from './clinical'

type TemplateContent = Pick<ProcedureTemplate, 'zones' | 'products' | 'indications'>

const toTemplate = (r: { id: string; organization_id: string; service_id: string | null; name: string; content: TemplateContent; version: number }): ProcedureTemplate => ({
  id: r.id, organizationId: r.organization_id, serviceId: r.service_id ?? undefined, name: r.name,
  zones: r.content.zones, products: r.content.products, indications: r.content.indications, version: r.version,
})

async function listTemplates({ db, organization }: Access, id?: string, lock = false): Promise<ProcedureTemplate[]> {
  const { rows } = await db.query<Parameters<typeof toTemplate>[0]>(
    `SELECT * FROM clinical.procedure_templates WHERE organization_id = $1 AND ($2::uuid IS NULL OR id = $2)
     ORDER BY normalize_text(name) COLLATE "C", id ${lock ? 'FOR UPDATE' : ''}`,
    [organization.id, id ?? null],
  )
  return rows.map(toTemplate)
}

const updateTemplateSchema = templateInputSchema.extend({ version: saveDraftSchema.shape.version })

export function encounterRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const patient = forPatient(deps)
  const routes = new Hono<Env>()
  const base = '/patients/:patientId/encounters'
  const idOf = (c: Ctx) => c.req.param('id') ?? ''

  /** Consultas propias sin cerrar, de cualquier paciente. */
  routes.get('/open-encounters', org('clinical_records.read', async ({ db, organization }) => {
    const { rows } = await db.query<{ id: string; patient_id: string; occurred_at: Date; reason: string; patient_name: string }>(
      `SELECT e.id, e.patient_id, e.occurred_at, v.content ->> 'reason' AS reason, concat_ws(' ', p.first_name, p.last_name) AS patient_name
       FROM clinical.encounters e
       JOIN clinical.encounter_versions v ON v.organization_id = e.organization_id AND v.encounter_id = e.id AND v.version = 1
       JOIN patients p ON p.organization_id = e.organization_id AND p.id = e.patient_id
       WHERE e.organization_id = $1 AND e.closed_at IS NULL AND e.professional_id = clinical.my_professional_id()
       ORDER BY e.occurred_at, e.id`,
      [organization.id],
    )
    return rows.map((r) => ({
      id: r.id, patientId: r.patient_id, occurredAt: r.occurred_at.toISOString(), reason: r.reason, patientName: r.patient_name,
    }))
  }))

  routes.post(base, patient('clinical_records.write', async (access, c) =>
    startEncounter(access, (await parseBody(c, startEncounterSchema)).appointmentId), 201))

  routes.put(`${base}/:id`, patient('clinical_records.write', async (access, c) =>
    saveDraft(access, idOf(c), await parseBody(c, saveDraftSchema))))

  routes.delete(`${base}/:id`, patient('clinical_records.write', (access, c) => discardDraft(access, idOf(c))))

  routes.post(`${base}/:id/close`, patient('clinical_records.write', async (access, c) =>
    closeEncounter(access, idOf(c), await parseBody(c, closeEncounterSchema)), 201))

  routes.post(`${base}/:id/amendments`, patient('clinical_records.write', async (access, c) => {
    const input = await parseBody(c, amendEncounterSchema)
    await lockPatient(access)
    const id = await createOnce(access, c, () => insertAmendment(access, idOf(c), input))
    return getAmendment(access, idOf(c), id)
  }, 201))

  // ---- Plantillas: no nombran pacientes, alcanza con el rol médico.
  routes.get('/procedure-templates', org('clinical_records.read', (access) => listTemplates(access)))

  routes.post('/procedure-templates', org('clinical_records.write', async (access, c) => {
    const { serviceId, name, ...content } = await parseBody(c, templateInputSchema)
    const id = await createOnce(access, c, async () => {
      await assertService(access, serviceId)
      const { rows } = await access.db.query<{ id: string }>(
        'INSERT INTO clinical.procedure_templates (organization_id, service_id, name, content) VALUES ($1, $2, $3, $4) RETURNING id',
        [access.organization.id, serviceId || null, name, JSON.stringify(content)],
      )
      await audit(access, 'clinical.templates.create', { type: 'procedure_template', id: rows[0]!.id })
      return rows[0]!.id
    })
    const saved = (await listTemplates(access, id))[0]
    if (!saved) throw new HttpProblem('not_found', 'Esa plantilla ya no existe')
    return saved
  }, 201))

  routes.put('/procedure-templates/:id', org('clinical_records.write', async (access, c) => {
    const { version, serviceId, name, ...content } = await parseBody(c, updateTemplateSchema)
    const id = idOf(c)
    const current = isUuid(id) ? (await listTemplates(access, id, true))[0] : undefined
    if (!current) throw new HttpProblem('not_found', 'Esa plantilla ya no existe')
    await assertService(access, serviceId)
    const fields = (t: Pick<ProcedureTemplate, 'serviceId' | 'name'> & TemplateContent) =>
      JSON.stringify([t.serviceId || null, t.name, t.zones, t.products.map((p) => [p.name, p.unit]), t.indications ?? null])
    // Reintento de un cambio que ya se aplicó: devolver lo guardado.
    if (fields({ serviceId, name, ...content }) === fields(current)) return current
    if (current.version !== version) {
      throw new HttpProblem('version_mismatch', 'La plantilla cambió mientras la editabas. Volvé a abrirla.')
    }
    await access.db.query(
      'UPDATE clinical.procedure_templates SET service_id = $3, name = $4, content = $5 WHERE organization_id = $1 AND id = $2',
      [access.organization.id, id, serviceId || null, name, JSON.stringify(content)],
    )
    await audit(access, 'clinical.templates.update', { type: 'procedure_template', id })
    return (await listTemplates(access, id))[0]
  }))

  // Las visitas guardan su propia copia: quitar una plantilla no cambia ninguna.
  routes.delete('/procedure-templates/:id', org('clinical_records.write', async (access, c) => {
    const id = idOf(c)
    if (!isUuid(id)) return
    const { rowCount } = await access.db.query('DELETE FROM clinical.procedure_templates WHERE organization_id = $1 AND id = $2', [access.organization.id, id])
    if (rowCount) await audit(access, 'clinical.templates.delete', { type: 'procedure_template', id })
  }))

  return routes
}
