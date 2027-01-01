import { http } from 'msw'
import { newId } from '@/core/ids'
import { dayRange, localDateOf, nowInstant } from '@/core/time'
import type { Appointment } from '@/modules/agenda/types'
import { looksLikeBlock, searchSimilar, suggest } from '@/modules/reconciliation/domain/suggest'
import { aliasesSchema, classificationSchema, completionSchema, unlinkSchema } from '@/modules/reconciliation/schemas'
import type {
  GoogleEventView,
  ReconciliationWeek,
  SameDayDetails,
} from '@/modules/reconciliation/types'
import type { Patient } from '@/modules/patients/types'
import { db } from '../db'
import { applyToGoogle, googleIdFor } from '../google'
import { appointmentsIn, assertService, calendarFor, SIMULATED_SYNC_MS, toView, toViews } from './agenda'
import { authorize, exclusive, HttpProblem, parseBody, respond, respondWrite, type Access } from './http'
import { findPatient } from './patients'

const PRACTICE_KIND = 'practice'

async function findAppointment(orgId: string, id: unknown): Promise<Appointment> {
  const appointment = await db.appointments.get(String(id))
  if (!appointment || appointment.organizationId !== orgId) throw new HttpProblem('not_found', 'No encontramos ese turno')
  return appointment
}

/** Guarda el cambio y lo deja esperando salir hacia Google. */
async function save(current: Appointment, changes: Partial<Appointment>): Promise<Appointment> {
  const next: Appointment = {
    ...current, ...changes, version: current.version + 1, updatedAt: nowInstant(), sync: 'pending',
  }
  await db.appointments.put(next)
  return next
}

const versionMismatch = async (current: Appointment) =>
  new HttpProblem('version_mismatch', 'El turno cambió mientras lo completabas', { current: await toView(current) })

/** Lleva a Google los cambios que ya esperaron lo suficiente. Repetirlo no cambia nada. */
async function flushGoogle({ organization }: Access): Promise<void> {
  const settled = (a: Appointment) => a.sync === 'pending' && Date.now() - Date.parse(a.updatedAt) > SIMULATED_SYNC_MS
  await exclusive(async () => {
    const waiting = (await db.appointments
      .where('[organizationId+start]')
      .between([organization.id, ''], [organization.id, '\uffff'])
      .toArray()).filter(settled)
    for (const appointment of waiting) {
      const existing = await db.googleEvents.where('appointmentId').equals(appointment.id).first()
      const patient = appointment.patientId ? await db.patients.get(appointment.patientId) : undefined
      const event = applyToGoogle(appointment, patient, organization, existing, nowInstant())
      await db.transaction('rw', db.googleEvents, db.appointments, async () => {
        if (event !== existing) await db.googleEvents.put(event)
        await db.appointments.update(appointment.id, { sync: 'synced' })
      })
    }
  })
}

export const reconciliationHandlers = [
  http.get('*/api/v1/organizations/:orgId/reconciliation', ({ request, params }) =>
    respond(async (): Promise<ReconciliationWeek> => {
      const access = await authorize(request, params.orgId, 'appointments.reconcile')
      const orgId = access.organization.id
      const query = new URL(request.url).searchParams
      const from = query.get('from')
      const to = query.get('to')
      if (!from || !to) throw new HttpProblem('validation', 'Falta el período')
      await flushGoogle(access)
      const [patients, services, classifications, rows, { views }] = await Promise.all([
        db.patients.where('organizationId').equals(orgId).toArray(),
        db.services.where('organizationId').equals(orgId).toArray(),
        db.eventClassifications.where('organizationId').equals(orgId).toArray(),
        appointmentsIn(orgId, from, to),
        calendarFor(access, from, to),
      ])
      const converted = new Map(classifications.map((c) => [c.appointmentId, c.eventId]))
      const blocks = new Set(classifications.filter((c) => c.as === 'block').map((c) => c.eventId))
      const appointments = await toViews(rows.filter((a) => a.attention !== 'cancelled'))
      return {
        appointments: appointments
          .sort((a, b) => a.start.localeCompare(b.start))
          .map((a) => ({
            ...a,
            suggestion: suggest(a.originalText, patients, services),
            convertedFromEventId: converted.get(a.id),
          })),
        events: views
          .filter((e) => e.sourceKind === PRACTICE_KIND)
          .map(({ visible: _visible, ...event }) => ({
            ...event, classifiedAsBlock: blocks.has(event.id), possibleBlock: looksLikeBlock(event.title),
          })),
      }
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/patients-similar', ({ request, params }) =>
    respond(async (): Promise<Patient[]> => {
      const { organization } = await authorize(request, params.orgId, 'patients.read')
      const q = new URL(request.url).searchParams.get('q') ?? ''
      return searchSimilar(await db.patients.where('organizationId').equals(organization.id).toArray(), q).slice(0, 5)
    }),
  ),

  http.post('*/api/v1/organizations/:orgId/appointments/:id/complete', ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorize(request, params.orgId, 'appointments.reconcile')
      const { organization } = access
      const { version, patientId, serviceId, acceptSameDay } = await parseBody(request, completionSchema)
      const saved = await exclusive(async () => {
        const current = await findAppointment(organization.id, params.id)
        // Reintento de algo que ya se guardó: responder lo mismo, sin otra versión.
        if (current.patientId === patientId && current.serviceId === serviceId) return current
        if (current.version !== version) throw await versionMismatch(current)
        await findPatient(organization.id, patientId)
        await assertService(organization.id, serviceId)
        const changesPatient = current.patientId !== patientId
        if (changesPatient && !acceptSameDay) {
          const day = dayRange(localDateOf(current.start, organization.timezone), organization.timezone)
          const others = (await appointmentsIn(organization.id, day.from, day.to)).filter(
            (a) => a.id !== current.id && a.patientId === patientId && a.attention !== 'cancelled',
          )
          if (others.length) {
            const details: SameDayDetails = { appointments: await toViews(others) }
            throw new HttpProblem('possible_duplicate', 'Ya tiene otro turno ese día', details)
          }
        }
        return save(current, {
          patientId,
          serviceId,
          // Lo que confirmó una persona no vale para otra. Completar nunca confirma.
          ...(current.patientId && changesPatient && { confirmation: 'not_requested' as const }),
        })
      })
      return toView(saved)
    }),
  ),

  http.post('*/api/v1/organizations/:orgId/appointments/:id/unlink', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.reconcile')
      const { version } = await parseBody(request, unlinkSchema)
      const saved = await exclusive(async () => {
        const current = await findAppointment(organization.id, params.id)
        if (!current.patientId && !current.serviceId) return current
        if (current.version !== version) throw await versionMismatch(current)
        if (current.attention === 'in_consultation' || current.attention === 'attended') {
          throw new HttpProblem('validation', 'Ya se registró la atención: no se puede desvincular')
        }
        return save(current, { patientId: undefined, serviceId: undefined, confirmation: 'not_requested' })
      })
      return toView(saved)
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/appointments/:id/google-event', ({ request, params }) =>
    respond(async (): Promise<GoogleEventView> => {
      const access = await authorize(request, params.orgId, 'appointments.read')
      await flushGoogle(access)
      const appointment = await findAppointment(access.organization.id, params.id)
      const event = await db.googleEvents.where('appointmentId').equals(appointment.id).first()
      return { event: event ?? null, pending: appointment.sync === 'pending' }
    }),
  ),

  http.put('*/api/v1/organizations/:orgId/calendar-events/:id/classification', ({ request, params }) =>
    respondWrite(async () => {
      const { organization, membership } = await authorize(request, params.orgId, 'appointments.reconcile')
      const { as } = await parseBody(request, classificationSchema)
      const orgId = organization.id
      const eventId = String(params.id)
      await exclusive(async () => {
        const previous = await db.eventClassifications.get(eventId)
        if (previous?.organizationId === orgId && previous.as === as) return
        const event = await db.calendarEvents.get(eventId)
        const source = event && (await db.calendarSources.get(event.sourceId))
        if (!event || event.organizationId !== orgId || source?.kind !== PRACTICE_KIND) {
          throw new HttpProblem('not_found', 'No encontramos ese evento')
        }
        if (as === 'block') {
          await db.eventClassifications.put({ eventId, organizationId: orgId, as, event })
          return
        }
        const professionalId =
          membership.professionalId ?? (await db.professionals.where('organizationId').equals(orgId).first())!.id
        const now = nowInstant()
        const appointment: Appointment = {
          id: newId(), organizationId: orgId, professionalId, start: event.start, end: event.end,
          originalText: event.title, origin: 'google', confirmation: 'not_requested', attention: 'scheduled',
          sync: 'synced', version: 1, createdAt: now, updatedAt: now,
        }
        // El turno ocupa el lugar del evento y queda vinculado al mismo evento de Google.
        await db.transaction('rw', db.calendarEvents, db.appointments, db.googleEvents, db.eventClassifications, async () => {
          await db.calendarEvents.delete(eventId)
          await db.appointments.add(appointment)
          await db.googleEvents.update(googleIdFor(eventId), { appointmentId: appointment.id })
          await db.eventClassifications.put({ eventId, organizationId: orgId, as, event, appointmentId: appointment.id })
        })
      })
    }),
  ),

  http.delete('*/api/v1/organizations/:orgId/calendar-events/:id/classification', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.reconcile')
      const eventId = String(params.id)
      await exclusive(async () => {
        const row = await db.eventClassifications.get(eventId)
        if (!row || row.organizationId !== organization.id) return
        const appointment = row.appointmentId ? await db.appointments.get(row.appointmentId) : undefined
        if (appointment && (appointment.patientId || appointment.start !== row.event.start || appointment.end !== row.event.end)) {
          throw new HttpProblem('validation', 'Ese turno ya tiene cambios. Deshacelos antes de volver a clasificarlo.')
        }
        await db.transaction('rw', db.calendarEvents, db.appointments, db.googleEvents, db.eventClassifications, async () => {
          if (row.appointmentId) {
            await db.appointments.delete(row.appointmentId)
            await db.calendarEvents.put(row.event)
            await db.googleEvents.update(googleIdFor(eventId), { appointmentId: undefined })
          }
          await db.eventClassifications.delete(eventId)
        })
      })
    }),
  ),

  http.patch('*/api/v1/organizations/:orgId/services/:id', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.reconcile')
      const { aliases } = await parseBody(request, aliasesSchema)
      const service = await db.services.get(String(params.id))
      if (service?.organizationId !== organization.id) throw new HttpProblem('not_found', 'No encontramos ese servicio')
      const next = { ...service, aliases }
      await db.services.put(next)
      return next
    }),
  ),
]
