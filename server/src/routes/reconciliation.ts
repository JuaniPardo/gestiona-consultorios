import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { normalizeText } from '@/core/text'
import { applyChanges, assertPatientChange } from '@/modules/agenda/domain/changes'
import type { Appointment } from '@/modules/agenda/types'
import { suggest } from '@/modules/reconciliation/domain/suggest'
import { aliasesSchema, classificationSchema, completionSchema, googleReviewSchema, unlinkSchema } from '@/modules/reconciliation/schemas'
import type { GoogleEventView, ReconciliationWeek, SameDayDetails } from '@/modules/reconciliation/types'
import type { Access } from '../access'
import { assertFree, assertService, getAppointment, listAppointments, listServices, lockAppointment, sameDayAppointments, saveAppointment } from '../appointments'
import { classifyEvent, listCalendarEvents } from '../calendarEvents'
import { isUuid } from '../db'
import { audit, forOrganization, parseBody, type Deps, type Env } from '../http'
import { allPatients, getPatient } from '../patients'
import { periodOf } from './agenda'

async function assertVersion(access: Access, current: Appointment, version: number) {
  if (current.version === version) return
  throw new HttpProblem('version_mismatch', 'El turno cambió mientras lo completabas', {
    current: await getAppointment(access, current.id),
  })
}

export function reconciliationRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()

  routes.get('/reconciliation', org('appointments.reconcile', async (access, c): Promise<ReconciliationWeek> => {
    const period = periodOf(c)
    const appointments = await listAppointments(access, period)
    const patients = await allPatients(access)
    const services = await listServices(access)
    return {
      appointments: appointments.map((a) => ({
        ...a,
        suggestion: suggest(a.originalText, patients, services),
        // Lo que nació en Google se puede volver a clasificar mientras no se haya completado.
        convertedFromEventId: a.origin === 'google' && !a.patientId ? a.id : undefined,
      })),
      events: await listCalendarEvents(access, period),
    }
  }))

  routes.post('/appointments/:id/complete', org('appointments.reconcile', async (access, c) => {
    const { version, patientId, serviceId, acceptSameDay } = await parseBody(c, completionSchema)
    const current = await lockAppointment(access, c.req.param('id') ?? '')
    // Reintento de algo que ya se guardó: responder lo mismo, sin otra versión.
    if (current.patientId === patientId && current.serviceId === serviceId) return getAppointment(access, current.id)
    await assertVersion(access, current, version)
    await getPatient(access, patientId)
    await assertService(access, serviceId)
    const changesPatient = current.patientId !== patientId
    if (changesPatient) assertPatientChange(current, patientId)
    if (changesPatient && !acceptSameDay) {
      const others = await sameDayAppointments(access, { id: current.id, start: current.start, patientId })
      if (others.length) {
        const details: SameDayDetails = { appointments: others }
        throw new HttpProblem('possible_duplicate', 'Ya tiene otro turno ese día', details)
      }
    }
    // Lo que confirmó una persona no vale para otra. Completar nunca confirma.
    const confirmation = current.patientId && changesPatient ? 'not_requested' : current.confirmation
    return saveAppointment(access, current, { ...current, patientId, serviceId, confirmation }, 'appointments.complete')
  }))

  routes.post('/appointments/:id/unlink', org('appointments.reconcile', async (access, c) => {
    const { version, serviceId } = await parseBody(c, unlinkSchema)
    const current = await lockAppointment(access, c.req.param('id') ?? '')
    if (!current.patientId && current.serviceId === serviceId) return getAppointment(access, current.id)
    await assertVersion(access, current, version)
    assertPatientChange(current, undefined)
    await assertService(access, serviceId)
    return saveAppointment(
      access, current, { ...current, patientId: undefined, serviceId, confirmation: 'not_requested' }, 'appointments.unlink',
    )
  }))

  routes.patch('/services/:id', org('appointments.reconcile', async (access, c) => {
    const { aliases } = await parseBody(c, aliasesSchema)
    const id = c.req.param('id') ?? ''
    const [service] = isUuid(id) ? await listServices(access, id) : []
    if (!service) throw new HttpProblem('not_found', 'No encontramos ese servicio')
    const next = [...new Set(aliases.map(normalizeText))].filter(Boolean)
    await access.db.query('DELETE FROM service_aliases WHERE organization_id = $1 AND service_id = $2', [access.organization.id, id])
    await access.db.query(
      'INSERT INTO service_aliases (organization_id, alias, service_id) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING',
      [access.organization.id, next, id],
    )
    await audit(access, 'services.aliases', { type: 'service', id }, { aliases: [service.aliases, next] })
    return (await listServices(access, id))[0]
  }))

  /** Google y la app dicen cosas distintas: la persona elige cuál vale. */
  routes.post('/appointments/:id/google-review', org('appointments.write', async (access, c) => {
    const { version, keep } = await parseBody(c, googleReviewSchema)
    const current = await lockAppointment(access, c.req.param('id') ?? '')
    const { googleReview: review } = await getAppointment(access, current.id)
    if (!review) return getAppointment(access, current.id)
    await assertVersion(access, current, version)
    const close = (sendAgain: boolean) =>
      access.db.query(
        `UPDATE google_event_links SET base_starts_at = coalesce(review_starts_at, base_starts_at), base_ends_at = coalesce(review_ends_at, base_ends_at),
           review = NULL, review_starts_at = NULL, review_ends_at = NULL, appointment_version = CASE WHEN $3 THEN 0 ELSE appointment_version END
         WHERE organization_id = $1 AND appointment_id = $2 AND review IS NOT NULL`,
        [access.organization.id, current.id, sendAgain],
      )
    if (keep === 'app') {
      await close(true)
      await audit(access, 'appointments.google_review', { type: 'appointment', id: current.id }, { keep, kind: review.kind })
      return getAppointment(access, current.id)
    }
    const changes = review.kind === 'moved' ? { start: review.start, end: review.end } : { attention: 'cancelled' as const }
    const { next, needsFreeSlot } = applyChanges(current, changes, access.organization.timezone, new Date().toISOString())
    // Lo eligió a la vista del horario: los avisos no frenan, otro turno en el mismo lugar sí.
    if (needsFreeSlot) await assertFree(access, next)
    await close(false)
    return saveAppointment(access, current, next, 'appointments.update')
  }))

  // El detalle del evento es de la demo, que tiene su Google simulado.
  routes.get('/appointments/:id/google-event', org('appointments.read', async (access, c): Promise<GoogleEventView> => {
    await getAppointment(access, c.req.param('id') ?? '')
    return { event: null, pending: false }
  }))
  routes.put('/calendar-events/:id/classification', org('appointments.reconcile', async (access, c) => {
    const { as } = await parseBody(c, classificationSchema)
    await classifyEvent(access, c.req.param('id') ?? '', as)
  }))
  routes.delete('/calendar-events/:id/classification', org('appointments.reconcile', (access, c) =>
    classifyEvent(access, c.req.param('id') ?? '', null)))

  return routes
}
