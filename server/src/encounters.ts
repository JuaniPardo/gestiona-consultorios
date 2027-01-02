import { HttpProblem } from '@/core/http/problem'
import { dayRange, localDateOf, today } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { checkContent, emptyContent } from '@/modules/clinical/domain/encounter'
import { draftContentSchema, encounterContentSchema, type closeEncounterSchema } from '@/modules/clinical/schemas'
import type {
  Encounter, EncounterAmendment, EncounterContent, EncounterDraft, EncounterDraftContent, EncounterDraftView, EncounterView,
} from '@/modules/clinical/types'
import type { z } from 'zod'
import { bookAppointment, listAppointments, listServices, lockAppointment, saveAppointment } from './appointments'
import { loadEncounters, loadPlan, lockPatient, revisePlan, type ClinicalAccess } from './clinical'
import { isUuid } from './db'
import { insertFollowUp, listAssignees, listFollowUps, saveFollowUp, usableAppointment } from './followUps'
import { audit } from './http'

/** Los nombres van en la ficha; cada consulta suelta se devuelve sin ellos. */
const toDraft = ({ professionalName: _name, ...draft }: EncounterDraftView): EncounterDraft => draft

const encounterOf = ({ professionalName: _name, amendments: _amendments, original, ...current }: EncounterView): Encounter => ({
  ...current, ...(original && { objective: undefined, evaluation: undefined, indications: undefined, ...original }),
})

const OPEN_ATTENTION = new Set<Appointment['attention']>(['scheduled', 'waiting', 'in_consultation'])

/** Consulta abierta propia. Una colega la ve en la ficha, pero no la escribe. */
async function ownDraft(access: ClinicalAccess, id: string): Promise<EncounterDraftView> {
  const draft = isUuid(id) ? (await loadEncounters(access, id)).open[0] : undefined
  if (!draft) throw new HttpProblem('not_found', 'Esa consulta ya no está abierta')
  if (draft.professionalId !== access.professionalId) {
    throw new HttpProblem('permission_denied', 'Esa consulta la está escribiendo otra persona')
  }
  return draft
}

async function registeredAppointments({ db, organization, patientId }: ClinicalAccess): Promise<Set<string>> {
  const { rows } = await db.query<{ appointment_id: string }>(
    `SELECT appointment_id FROM clinical.encounters
     WHERE organization_id = $1 AND patient_id = $2 AND appointment_id IS NOT NULL`,
    [organization.id, patientId],
  )
  return new Set(rows.map((r) => r.appointment_id))
}

/** Turno al que corresponde la consulta: el indicado, o el de hoy más cercano a esta hora. Queda retenido. */
async function appointmentFor(access: ClinicalAccess, id: string | undefined): Promise<Appointment | undefined> {
  const { organization, patientId, professionalId } = access
  const tz = organization.timezone
  const registered = await registeredAppointments(access)
  if (id) {
    const found = await lockAppointment(access, id).catch((error: unknown) => {
      if (error instanceof HttpProblem) return undefined
      throw error
    })
    if (found?.patientId !== patientId || found.professionalId !== professionalId || ['cancelled', 'no_show'].includes(found.attention)) {
      throw new HttpProblem('validation', 'Ese turno no corresponde a una atención tuya con esta paciente')
    }
    if (localDateOf(found.start, tz) > today(tz)) throw new HttpProblem('validation', 'Ese turno todavía no llegó')
    if (registered.has(id)) throw new HttpProblem('validation', 'Ese turno ya tiene su consulta registrada')
    return found
  }
  const distance = (a: Appointment) => Math.abs(Date.parse(a.start) - Date.now())
  const nearest = (await listAppointments(access, { ...dayRange(today(tz), tz), patientId, professionalId }))
    .filter((a) => localDateOf(a.start, tz) === today(tz) && OPEN_ATTENTION.has(a.attention) && !registered.has(a.id))
    .sort((a, b) => distance(a) - distance(b))[0]
  if (!nearest) return undefined
  const locked = await lockAppointment(access, nearest.id)
  // Cambió en este instante desde la agenda: la consulta empieza sin turno, como si no estuviera.
  return locked.patientId === patientId && OPEN_ATTENTION.has(locked.attention) ? locked : undefined
}

/** Empezar dos veces devuelve la misma consulta. */
export async function startEncounter(access: ClinicalAccess, appointmentId: string | undefined): Promise<EncounterDraft> {
  await lockPatient(access)
  const open = (await loadEncounters(access)).open.find((d) => d.professionalId === access.professionalId)
  if (open) {
    if (!appointmentId || open.appointmentId === appointmentId) return toDraft(open)
    throw new HttpProblem('validation', 'Esta paciente tiene otra consulta sin cerrar. Cerrala o descartala antes de empezar esta.')
  }
  const { db, organization, patientId, professionalId, userId } = access
  const appointment = await appointmentFor(access, appointmentId)
  const now = new Date().toISOString()
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO clinical.encounters (organization_id, patient_id, professional_id, appointment_id, previous_attention, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      organization.id, patientId, professionalId, appointment?.id ?? null, appointment?.attention ?? null,
      // Lo que se registra más tarde conserva la hora del turno.
      appointment && appointment.start < now ? appointment.start : now,
    ],
  )
  const id = rows[0]!.id
  await db.query(
    `INSERT INTO clinical.encounter_versions (organization_id, encounter_id, patient_id, version, content, author_id)
     VALUES ($1, $2, $3, 1, $4, $5)`,
    [organization.id, id, patientId, JSON.stringify(emptyContent()), userId],
  )
  if (appointment && ['scheduled', 'waiting'].includes(appointment.attention)) {
    await saveAppointment(access, appointment, { ...appointment, attention: 'in_consultation' }, 'appointments.update')
  }
  await audit(access, 'clinical.encounters.start', { type: 'encounter', id })
  return toDraft(await ownDraft(access, id))
}

/** Mismo contenido, sin depender del orden de los campos. */
const sameContent = (a: EncounterDraftContent, b: EncounterDraftContent) =>
  JSON.stringify(draftContentSchema.parse(a)) === JSON.stringify(draftContentSchema.parse(b))

const changedElsewhere = (current: EncounterDraftView) =>
  new HttpProblem('version_mismatch', 'Esta consulta se modificó en otra ventana', { current: toDraft(current) })

export async function saveDraft(
  access: ClinicalAccess, id: string, { version, content }: { version: number; content: EncounterDraftContent },
): Promise<EncounterDraft> {
  await lockPatient(access)
  const draft = await ownDraft(access, id)
  if (sameContent(draft.content, content)) return toDraft(draft)
  if (draft.version !== version) throw changedElsewhere(draft)
  const params = [access.organization.id, id]
  await access.db.query(
    'UPDATE clinical.encounter_versions SET content = $3, saved_at = now() WHERE organization_id = $1 AND encounter_id = $2 AND version = 1',
    [...params, JSON.stringify(content)],
  )
  await access.db.query('UPDATE clinical.encounters SET draft_version = draft_version + 1 WHERE organization_id = $1 AND id = $2', params)
  return toDraft(await ownDraft(access, id))
}

export async function discardDraft(access: ClinicalAccess, id: string): Promise<void> {
  const { db, organization } = access
  await lockPatient(access)
  const found = isUuid(id) ? await loadEncounters(access, id) : { closed: [], open: [] }
  // Ya se descartó en un intento anterior.
  if (!found.closed.length && !found.open.length) return
  const draft = await ownDraft(access, id)
  const params = [organization.id, id]
  const photos = await db.query('SELECT 1 FROM clinical.photos WHERE organization_id = $1 AND encounter_id = $2 LIMIT 1', params)
  if (photos.rowCount) {
    throw new HttpProblem('validation', 'Esta consulta ya tiene fotos guardadas, así que no se puede descartar. Cerrala como visita.')
  }
  const decisions = await db.query('SELECT 1 FROM clinical.image_use_decisions WHERE organization_id = $1 AND encounter_id = $2 LIMIT 1', params)
  if (decisions.rowCount) {
    throw new HttpProblem('validation', 'Hay una autorización de imágenes registrada sobre esta consulta, así que no se puede descartar. Cerrala como visita.')
  }
  const appointment = draft.appointmentId ? await lockAppointment(access, draft.appointmentId) : undefined
  await db.query('DELETE FROM clinical.encounter_versions WHERE organization_id = $1 AND encounter_id = $2', params)
  await db.query('DELETE FROM clinical.encounters WHERE organization_id = $1 AND id = $2', params)
  if (appointment?.attention === 'in_consultation') {
    await saveAppointment(access, appointment, { ...appointment, attention: draft.previousAttention ?? 'scheduled' }, 'appointments.update')
  }
  await audit(access, 'clinical.encounters.discard', { type: 'encounter', id })
}

function requireContent(draft: EncounterDraftContent): EncounterContent {
  const { content, problems } = checkContent(draft)
  if (problems) throw new HttpProblem('validation', 'Faltan datos para cerrar', { fields: problems })
  return content
}

type CloseInput = z.output<typeof closeEncounterSchema>

/** Deja lo acordado: un turno, un seguimiento o nada. Todo queda unido a esta visita. */
async function saveOutcome(access: ClinicalAccess, encounterId: string, outcome: CloseInput['outcome']): Promise<void> {
  const { organization, patientId, professionalId, userId } = access
  if (outcome.type === 'on_demand') return
  const assignees = await listAssignees(access)
  if (outcome.type === 'follow_up') {
    const { kind, reason, reviewOn, responsibleUserId } = outcome
    if (reviewOn < today(organization.timezone)) throw new HttpProblem('validation', 'La fecha de revisión ya pasó')
    const membershipId = assignees.find((a) => a.userId === responsibleUserId)?.membershipId
    if (!membershipId) throw new HttpProblem('validation', 'Elegí a alguien del consultorio')
    await insertFollowUp(access, { patientId, encounterId, membershipId, kind, reason, reviewOn })
    return
  }
  let id = outcome.appointmentId
  if (outcome.appointment) {
    const { start, end, serviceId, acceptWarnings } = outcome.appointment
    const slot = { start: new Date(start).toISOString(), end: new Date(end).toISOString(), serviceId }
    id = await bookAppointment(access, { ...slot, patientId, professionalId, originalText: '', deposit: 'pending' }, acceptWarnings)
  }
  const appointment = await usableAppointment(access, patientId, id!)
  const service = appointment.serviceId ? (await listServices(access, appointment.serviceId))[0] : undefined
  await insertFollowUp(access, {
    patientId, encounterId, kind: 'next_visit', reason: service?.name ?? 'Próxima visita', appointmentId: appointment.id,
    reviewOn: localDateOf(appointment.start, organization.timezone), membershipId: assignees.find((a) => a.userId === userId)!.membershipId,
  })
}

/** Lo que se había acordado para este turno queda cumplido; lo demás, solo si se eligió. */
async function resolvePrevious(access: ClinicalAccess, appointmentId: string | undefined, chosen: string[]) {
  const previous = await listFollowUps(access, { patientId: access.patientId })
  if (chosen.some((id) => !previous.some((f) => f.id === id))) throw new HttpProblem('not_found', 'No encontramos ese pendiente')
  for (const row of previous) {
    const fulfilled = row.status === 'scheduled' && row.appointmentId !== undefined && row.appointmentId === appointmentId
    if (row.status !== 'resolved' && (fulfilled || chosen.includes(row.id))) await saveFollowUp(access, row.id, { status: 'resolved' })
  }
}

/** Todo o nada: visita, plan, turno y seguimientos se guardan juntos. */
export async function closeEncounter(access: ClinicalAccess, id: string, input: CloseInput): Promise<Encounter> {
  const { db, organization } = access
  await lockPatient(access)
  const before = isUuid(id) ? (await loadEncounters(access, id)).closed[0] : undefined
  // Reintento de un cierre que ya se guardó.
  if (before) return encounterOf(before)
  const draft = await ownDraft(access, id)
  if (draft.version !== input.version) throw changedElsewhere(draft)
  const content = requireContent(draft.content)
  const attended = draft.appointmentId ? await lockAppointment(access, draft.appointmentId) : undefined

  await resolvePrevious(access, draft.appointmentId, input.resolvedFollowUpIds)
  await saveOutcome(access, id, input.outcome)
  await db.query(
    `UPDATE clinical.encounter_versions SET content = $3, saved_at = now(), locked_at = now()
     WHERE organization_id = $1 AND encounter_id = $2 AND version = 1`,
    [organization.id, id, JSON.stringify(content)],
  )
  await db.query(
    'UPDATE clinical.encounters SET closed_at = now(), outcome = $3, outcome_note = $4 WHERE organization_id = $1 AND id = $2',
    [organization.id, id, input.outcome.type, (input.outcome.type === 'on_demand' && input.outcome.note) || null],
  )
  if (input.completedStepIds.length) {
    const changes = [...new Set(input.completedStepIds)].map((stepId) => ({ type: 'complete' as const, stepId, encounterId: id }))
    await revisePlan(access, (await loadPlan(access)).at(-1), changes, [{ id, procedures: content.procedures }], id)
  }
  if (attended && OPEN_ATTENTION.has(attended.attention)) {
    await saveAppointment(access, attended, { ...attended, attention: 'attended' }, 'appointments.update')
  }
  await audit(access, 'clinical.encounters.close', { type: 'encounter', id }, { outcome: input.outcome.type })
  return encounterOf((await loadEncounters(access, id)).closed[0]!)
}

const canonical = ({ reason, objective, evaluation, procedures, indications }: EncounterContent) =>
  JSON.stringify(encounterContentSchema.parse({ reason, objective, evaluation, procedures, indications }))

/** Guarda una corrección. Llamar dentro de `createOnce` y con la paciente retenida. */
export async function insertAmendment(
  access: ClinicalAccess, encounterId: string, { baseNumber, content: draft, reason }: { baseNumber: number; content: EncounterDraftContent; reason: string },
): Promise<string> {
  const encounter = isUuid(encounterId) ? (await loadEncounters(access, encounterId)).closed[0] : undefined
  if (!encounter) throw new HttpProblem('not_found', 'No encontramos esa visita')
  if (encounter.amendments.length !== baseNumber) {
    throw new HttpProblem('version_mismatch', 'Esta visita se corrigió mientras escribías. Cerrá, mirá la versión nueva y volvé a corregir.')
  }
  const content = requireContent(draft)
  const steps = (await loadPlan(access)).at(-1)?.steps ?? []
  if (!content.procedures.length && steps.some((s) => s.status === 'done' && s.encounterId === encounterId)) {
    throw new HttpProblem('validation', 'El plan tiene un paso realizado en esta visita. Corregí primero ese paso.')
  }
  if (canonical(content) === canonical(encounter)) throw new HttpProblem('validation', 'Todavía no cambiaste nada de la visita')
  const { rows } = await access.db.query<{ id: string }>(
    `INSERT INTO clinical.encounter_versions
       (organization_id, encounter_id, patient_id, version, content, author_id, amendment_reason, locked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now()) RETURNING id`,
    [access.organization.id, encounterId, access.patientId, baseNumber + 2, JSON.stringify(content), access.userId, reason],
  )
  await audit(access, 'clinical.encounters.amend', { type: 'encounter', id: encounterId }, { number: baseNumber + 1 })
  return rows[0]!.id
}

export async function getAmendment(access: ClinicalAccess, encounterId: string, id: string): Promise<EncounterAmendment> {
  const { authorName: _name, ...amendment } = (await loadEncounters(access, encounterId)).closed[0]!.amendments.find((a) => a.id === id)!
  return amendment
}
