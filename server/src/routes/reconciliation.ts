import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { normalizeText } from '@/core/text'
import { assertPatientChange } from '@/modules/agenda/domain/changes'
import type { Appointment } from '@/modules/agenda/types'
import { suggest } from '@/modules/reconciliation/domain/suggest'
import { aliasesSchema, classificationSchema, completionSchema, unlinkSchema } from '@/modules/reconciliation/schemas'
import type { GoogleEventView, ReconciliationWeek, SameDayDetails } from '@/modules/reconciliation/types'
import type { Access } from '../access'
import { assertService, getAppointment, listAppointments, listServices, lockAppointment, sameDayAppointments, saveAppointment } from '../appointments'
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
    const appointments = await listAppointments(access, periodOf(c))
    const patients = await allPatients(access)
    const services = await listServices(access)
    return {
      appointments: appointments.map((a) => ({ ...a, suggestion: suggest(a.originalText, patients, services) })),
      events: [],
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

  // Sin Google conectado ningún turno tiene evento, ni hay eventos sueltos para clasificar.
  routes.get('/appointments/:id/google-event', org('appointments.read', async (access, c): Promise<GoogleEventView> => {
    await getAppointment(access, c.req.param('id') ?? '')
    return { event: null, pending: false }
  }))
  routes.put('/calendar-events/:id/classification', org('appointments.reconcile', async (_access, c) => {
    await parseBody(c, classificationSchema)
    throw new HttpProblem('not_found', 'No encontramos ese evento')
  }))
  routes.delete('/calendar-events/:id/classification', org('appointments.reconcile', async () => undefined))

  return routes
}
