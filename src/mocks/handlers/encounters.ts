import { http } from 'msw'
import { newId } from '@/core/ids'
import { localDateOf, nowInstant, today } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { checkContent, emptyContent } from '@/modules/clinical/domain/encounter'
import { applyPlanChange, PlanRuleError } from '@/modules/clinical/domain/plan'
import {
  amendEncounterSchema,
  closeEncounterSchema,
  draftContentSchema,
  saveDraftSchema,
  startEncounterSchema,
  templateInputSchema,
} from '@/modules/clinical/schemas'
import type {
  Encounter,
  EncounterAmendment,
  EncounterContent,
  EncounterDraft,
  EncounterDraftContent,
  EncounterOutcome,
  PlanRevision,
  PlanStep,
  ProcedureTemplate,
} from '@/modules/clinical/types'
import type { FollowUp } from '@/modules/followups/types'
import { db } from '../db'
import { assertService, prepareAppointment } from './agenda'
import { authorizeClinical, encountersOf, planOf } from './clinical'
import { assigneesOf, changed, followUpToSchedule, usableAppointment } from './followups'
import { authorize, createOnce, exclusive, HttpProblem, parseBody, respond, respondWrite } from './http'

type Request = Parameters<typeof authorize>[0]

const ORG = '*/api/v1/organizations/:orgId'
const ENCOUNTERS = `${ORG}/patients/:patientId/encounters`

const authorizeWrite = (request: Request, params: Record<string, unknown>) =>
  authorizeClinical(request, params, 'clinical_records.write')
type DoctorAccess = Awaited<ReturnType<typeof authorizeWrite>>

/** Cada módulo suma acá lo que impide descartar una consulta, por ejemplo fotos ya guardadas. */
export async function assertDiscardable(encounterId: string): Promise<void> {
  const photos = await db.photos.where('encounterId').equals(encounterId).count()
  if (photos) {
    throw new HttpProblem('validation', 'Esta consulta ya tiene fotos guardadas, así que no se puede descartar. Cerrala como visita.')
  }
}

const draftsOf = (orgId: string, patientId: string) =>
  db.encounterDrafts.where('[organizationId+patientId]').equals([orgId, patientId]).toArray()

/** Borrador propio. Una colega lo ve en la ficha, pero no lo escribe. */
async function ownDraft(access: DoctorAccess, id: string): Promise<EncounterDraft> {
  const draft = await db.encounterDrafts.get(id)
  if (!draft || draft.organizationId !== access.organization.id || draft.patientId !== access.patientId) {
    throw new HttpProblem('not_found', 'Esa consulta ya no está abierta')
  }
  if (draft.professionalId !== access.professionalId) {
    throw new HttpProblem('permission_denied', 'Esa consulta la está escribiendo otra persona')
  }
  return draft
}

const registered = async (access: DoctorAccess, appointmentId: string) =>
  (await db.encounters.where('[organizationId+patientId]').equals([access.organization.id, access.patientId]).toArray())
    .some((e) => e.appointmentId === appointmentId)

/** Turno al que corresponde la consulta: el indicado, o el de hoy más cercano a esta hora. */
async function appointmentFor(access: DoctorAccess, id: string | undefined): Promise<Appointment | undefined> {
  const { organization, patientId, professionalId } = access
  const tz = organization.timezone
  if (id) {
    const appointment = await db.appointments.get(id)
    if (
      appointment?.organizationId !== organization.id || appointment.patientId !== patientId ||
      appointment.professionalId !== professionalId || appointment.attention === 'cancelled' || appointment.attention === 'no_show'
    ) {
      throw new HttpProblem('validation', 'Ese turno no corresponde a una atención tuya con esta paciente')
    }
    if (localDateOf(appointment.start, tz) > today(tz)) throw new HttpProblem('validation', 'Ese turno todavía no llegó')
    if (await registered(access, id)) throw new HttpProblem('validation', 'Ese turno ya tiene su consulta registrada')
    return appointment
  }
  const rows = await db.appointments.where('[organizationId+patientId]').equals([organization.id, patientId]).toArray()
  const open: Appointment[] = []
  for (const a of rows) {
    const current = a.professionalId === professionalId && localDateOf(a.start, tz) === today(tz) &&
      ['scheduled', 'waiting', 'in_consultation'].includes(a.attention)
    if (current && !(await registered(access, a.id))) open.push(a)
  }
  const distance = (a: Appointment) => Math.abs(Date.parse(a.start) - Date.now())
  return open.sort((a, b) => distance(a) - distance(b))[0]
}

const withAttention = (a: Appointment, attention: Appointment['attention']): Appointment => ({
  ...a, attention, version: a.version + 1, updatedAt: nowInstant(),
})

/** Mismo contenido, sin depender del orden de los campos. */
const sameContent = (a: EncounterDraftContent, b: EncounterDraftContent) =>
  JSON.stringify(draftContentSchema.parse(a)) === JSON.stringify(draftContentSchema.parse(b))

function requireContent(draft: EncounterDraftContent): EncounterContent {
  const { content, problems } = checkContent(draft)
  if (problems) throw new HttpProblem('validation', 'Faltan datos para cerrar', { fields: problems })
  return content
}

async function planAfter(
  access: DoctorAccess, encounter: Encounter, stepIds: string[],
): Promise<PlanRevision | undefined> {
  if (!stepIds.length) return undefined
  const { organization, patientId, user } = access
  const current = (await planOf(organization.id, patientId)).at(-1)
  let steps: PlanStep[] = current?.steps ?? []
  try {
    for (const stepId of new Set(stepIds)) {
      steps = applyPlanChange(steps, { type: 'complete', stepId, encounterId: encounter.id }, { newId, encounters: [encounter] })
    }
  } catch (error) {
    if (error instanceof PlanRuleError) throw new HttpProblem('validation', error.message)
    throw error
  }
  return {
    id: newId(), organizationId: organization.id, patientId, revision: (current?.revision ?? 0) + 1, steps,
    authorId: user.id, createdAt: encounter.closedAt, encounterId: encounter.id,
  }
}

const templates = (orgId: string) => db.procedureTemplates.where('organizationId').equals(orgId).toArray()

async function findTemplate(orgId: string, id: string): Promise<ProcedureTemplate> {
  const template = await db.procedureTemplates.get(id)
  if (template?.organizationId !== orgId) throw new HttpProblem('not_found', 'Esa plantilla ya no existe')
  return template
}

const updateTemplateSchema = templateInputSchema.extend({ version: saveDraftSchema.shape.version })

export const encounterHandlers = [
  /** Consultas propias sin cerrar, de cualquier paciente. */
  http.get(`${ORG}/open-encounters`, ({ request, params }) =>
    respond(async () => {
      const { organization, membership } = await authorize(request, params.orgId, 'clinical_records.read')
      const rows = (await db.encounterDrafts.where('organizationId').equals(organization.id).toArray())
        .filter((d) => d.professionalId === membership.professionalId)
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
      const patients = await db.patients.bulkGet(rows.map((d) => d.patientId))
      return rows.map(({ id, patientId, occurredAt, content }, i) => ({
        id, patientId, occurredAt, reason: content.reason, patientName: [patients[i]?.firstName, patients[i]?.lastName].filter(Boolean).join(' '),
      }))
    }),
  ),

  // Empezar dos veces devuelve la misma consulta: no hace falta clave.
  http.post(ENCOUNTERS, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeWrite(request, params)
      const { appointmentId } = await parseBody(request, startEncounterSchema)
      const { organization, patientId, professionalId } = access
      return exclusive(async () => {
        const open = (await draftsOf(organization.id, patientId)).find((d) => d.professionalId === professionalId)
        if (open) {
          if (!appointmentId || open.appointmentId === appointmentId) return open
          throw new HttpProblem('validation', 'Esta paciente tiene otra consulta sin cerrar. Cerrala o descartala antes de empezar esta.')
        }
        const appointment = await appointmentFor(access, appointmentId)
        const now = nowInstant()
        const draft: EncounterDraft = {
          id: newId(), organizationId: organization.id, patientId, professionalId,
          appointmentId: appointment?.id, previousAttention: appointment?.attention,
          // Lo que se registra más tarde conserva la hora del turno.
          occurredAt: appointment && appointment.start < now ? appointment.start : now,
          content: emptyContent(), version: 1, savedAt: now,
        }
        await db.transaction('rw', db.encounterDrafts, db.appointments, async () => {
          await db.encounterDrafts.add(draft)
          if (appointment && ['scheduled', 'waiting'].includes(appointment.attention)) {
            await db.appointments.put(withAttention(appointment, 'in_consultation'))
          }
        })
        return draft
      })
    }, 201),
  ),

  http.put(`${ENCOUNTERS}/:id`, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeWrite(request, params)
      const { version, content } = await parseBody(request, saveDraftSchema)
      return exclusive(async () => {
        const draft = await ownDraft(access, String(params.id))
        if (sameContent(draft.content, content)) return draft
        if (draft.version !== version) {
          throw new HttpProblem('version_mismatch', 'Esta consulta se modificó en otra ventana', { current: draft })
        }
        const next: EncounterDraft = { ...draft, content, version: version + 1, savedAt: nowInstant() }
        await db.encounterDrafts.put(next)
        return next
      })
    }),
  ),

  http.delete(`${ENCOUNTERS}/:id`, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeWrite(request, params)
      await exclusive(async () => {
        const id = String(params.id)
        // Ya se descartó en un intento anterior.
        if (!(await db.encounterDrafts.get(id)) && !(await db.encounters.get(id))) return
        const draft = await ownDraft(access, id)
        await assertDiscardable(draft.id)
        const appointment = draft.appointmentId ? await db.appointments.get(draft.appointmentId) : undefined
        await db.transaction('rw', db.encounterDrafts, db.appointments, async () => {
          await db.encounterDrafts.delete(draft.id)
          if (appointment?.attention === 'in_consultation') {
            await db.appointments.put(withAttention(appointment, draft.previousAttention ?? 'scheduled'))
          }
        })
      })
    }),
  ),

  // Todo o nada: visita, plan, turno y seguimientos se guardan juntos.
  http.post(`${ENCOUNTERS}/:id/close`, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeWrite(request, params)
      const input = await parseBody(request, closeEncounterSchema)
      const { organization, patientId, user } = access
      const orgId = organization.id
      const id = String(params.id)
      return exclusive(async () => {
        const closed = await db.encounters.get(id)
        // Reintento de un cierre que ya se guardó.
        if (closed?.organizationId === orgId && closed.patientId === patientId) return closed
        const draft = await ownDraft(access, id)
        if (draft.version !== input.version) {
          throw new HttpProblem('version_mismatch', 'Esta consulta se modificó en otra ventana', { current: draft })
        }
        const now = nowInstant()
        const appointments: Appointment[] = []
        const followUps: FollowUp[] = []

        const base = {
          id: newId(), organizationId: orgId, patientId, encounterId: id, version: 1, createdAt: now, updatedAt: now,
        }
        let outcome: EncounterOutcome
        if (input.outcome.type === 'on_demand') {
          outcome = { type: 'on_demand', note: input.outcome.note }
        } else if (input.outcome.type === 'follow_up') {
          const { type, ...followUp } = input.outcome
          if (followUp.reviewOn < today(organization.timezone)) throw new HttpProblem('validation', 'La fecha de revisión ya pasó')
          if (!(await assigneesOf(orgId)).some((a) => a.userId === followUp.responsibleUserId)) {
            throw new HttpProblem('validation', 'Elegí a alguien del consultorio')
          }
          followUps.push({ ...base, ...followUp, status: 'open' })
          outcome = { type, followUpId: base.id }
        } else {
          const { appointmentId, appointment: slot } = input.outcome
          const appointment = appointmentId
            ? await usableAppointment(orgId, patientId, appointmentId)
            : await prepareAppointment(access, {
                ...slot!, patientId, professionalId: access.professionalId, originalText: '',
                administrativeNote: undefined, contactPreference: undefined, deposit: 'pending', followUpId: undefined,
              })
          if (!appointmentId) appointments.push(appointment)
          const service = appointment.serviceId ? await db.services.get(appointment.serviceId) : undefined
          followUps.push({
            ...base, kind: 'next_visit', reason: service?.name ?? 'Próxima visita',
            reviewOn: localDateOf(appointment.start, organization.timezone),
            responsibleUserId: user.id, status: 'scheduled', appointmentId: appointment.id,
          })
          outcome = { type: 'scheduled', followUpId: base.id }
        }

        const encounter: Encounter = {
          id, organizationId: orgId, patientId, professionalId: draft.professionalId, appointmentId: draft.appointmentId,
          occurredAt: draft.occurredAt, closedAt: now, ...requireContent(draft.content), outcome,
        }
        const revision = await planAfter(access, encounter, input.completedStepIds)

        // Lo que se había acordado para este turno queda cumplido; lo demás, solo si se eligió.
        const previous = await db.followUps.where('[organizationId+patientId]').equals([orgId, patientId]).toArray()
        for (const followUpId of input.resolvedFollowUpIds) await followUpToSchedule(access, followUpId, patientId)
        for (const row of previous) {
          const fulfilled = row.status === 'scheduled' && row.appointmentId !== undefined && row.appointmentId === draft.appointmentId
          if (row.status !== 'resolved' && (fulfilled || input.resolvedFollowUpIds.includes(row.id))) {
            followUps.push(changed(row, { status: 'resolved', resolvedAt: now, resolvedBy: user.id }))
          }
        }

        const attended = draft.appointmentId ? await db.appointments.get(draft.appointmentId) : undefined
        if (attended && ['scheduled', 'waiting', 'in_consultation'].includes(attended.attention)) {
          appointments.push(withAttention(attended, 'attended'))
        }

        await db.transaction('rw', [db.encounters, db.encounterDrafts, db.appointments, db.followUps, db.planRevisions], async () => {
          await db.encounters.add(encounter)
          await db.encounterDrafts.delete(id)
          await db.appointments.bulkPut(appointments)
          await db.followUps.bulkPut(followUps)
          if (revision) await db.planRevisions.add(revision)
        })
        return encounter
      })
    }, 201),
  ),

  http.post(`${ENCOUNTERS}/:id/amendments`, ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorizeWrite(request, params)
      const { baseNumber, content: draft, reason } = await parseBody(request, amendEncounterSchema)
      const { organization, patientId, user } = access
      return exclusive(() =>
        createOnce(organization.id, request, db.encounterAmendments, async (): Promise<EncounterAmendment> => {
          const encounter = await db.encounters.get(String(params.id))
          if (encounter?.organizationId !== organization.id || encounter.patientId !== patientId) {
            throw new HttpProblem('not_found', 'No encontramos esa visita')
          }
          const previous = (await db.encounterAmendments.where('[organizationId+patientId]').equals([organization.id, patientId]).toArray())
            .filter((a) => a.encounterId === encounter.id)
          if (previous.length !== baseNumber) {
            throw new HttpProblem('version_mismatch', 'Esta visita se corrigió mientras escribías. Cerrá, mirá la versión nueva y volvé a corregir.')
          }
          const content = requireContent(draft)
          const steps = (await planOf(organization.id, patientId)).at(-1)?.steps ?? []
          if (!content.procedures.length && steps.some((s) => s.status === 'done' && s.encounterId === encounter.id)) {
            throw new HttpProblem('validation', 'El plan tiene un paso realizado en esta visita. Corregí primero ese paso.')
          }
          const current = (await encountersOf(organization.id, patientId)).find((e) => e.id === encounter.id)!
          const { procedures, ...text } = content
          const unchanged =
            JSON.stringify(procedures) === JSON.stringify(encounterProcedures(current)) &&
            (['reason', 'objective', 'evaluation', 'indications'] as const).every((k) => text[k] === current[k])
          if (unchanged) throw new HttpProblem('validation', 'Todavía no cambiaste nada de la visita')
          return {
            id: newId(), organizationId: organization.id, patientId, encounterId: encounter.id, number: baseNumber + 1,
            content, reason, authorId: user.id, createdAt: nowInstant(),
          }
        }),
      )
    }, 201),
  ),

  // ---- Plantillas: no nombran pacientes, alcanza con el rol médico.
  http.get(`${ORG}/procedure-templates`, ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'clinical_records.read')
      return (await templates(organization.id)).sort((a, b) => a.name.localeCompare(b.name, 'es'))
    }),
  ),

  http.post(`${ORG}/procedure-templates`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'clinical_records.write')
      const input = await parseBody(request, templateInputSchema)
      await assertService(organization.id, input.serviceId)
      return exclusive(() =>
        createOnce(organization.id, request, db.procedureTemplates, async (): Promise<ProcedureTemplate> => ({
          id: newId(), organizationId: organization.id, ...input, version: 1,
        })),
      )
    }, 201),
  ),

  http.put(`${ORG}/procedure-templates/:id`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'clinical_records.write')
      const { version, ...input } = await parseBody(request, updateTemplateSchema)
      await assertService(organization.id, input.serviceId)
      return exclusive(async () => {
        const current = await findTemplate(organization.id, String(params.id))
        const next: ProcedureTemplate = { id: current.id, organizationId: organization.id, ...input, version: current.version }
        const fields = ({ serviceId, name, zones, products, indications }: ProcedureTemplate) =>
          JSON.stringify([serviceId, name, zones, products.map((p) => [p.name, p.unit]), indications])
        if (fields(next) === fields(current)) return current
        if (current.version !== version) {
          throw new HttpProblem('version_mismatch', 'La plantilla cambió mientras la editabas. Volvé a abrirla.')
        }
        next.version = version + 1
        await db.procedureTemplates.put(next)
        return next
      })
    }),
  ),

  // Las visitas guardan su propia copia: quitar una plantilla no cambia ninguna.
  http.delete(`${ORG}/procedure-templates/:id`, ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'clinical_records.write')
      await exclusive(async () => {
        const template = await db.procedureTemplates.get(String(params.id))
        if (template?.organizationId === organization.id) await db.procedureTemplates.delete(template.id)
      })
    }),
  ),
]

/** Con los campos en el mismo orden que devuelve la validación, para poder comparar. */
const encounterProcedures = (content: EncounterContent) =>
  content.procedures.map((p) => ({
    serviceId: p.serviceId, name: p.name, zones: p.zones,
    products: p.products.map((x) => ({ name: x.name, amount: x.amount, unit: x.unit, lot: x.lot })),
  }))
