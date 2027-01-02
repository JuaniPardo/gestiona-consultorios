import { Hono } from 'hono'
import { z } from 'zod'
import { canIn } from '@/core/auth/permissions'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import { dayRange, isLocalDate, type Instant } from '@/core/time'
import { findSlots } from '@/modules/agenda/domain/availability'
import { applyChanges, changedFields } from '@/modules/agenda/domain/changes'
import { appointmentInputSchema, appointmentPatchSchema } from '@/modules/agenda/schemas'
import type { AgendaCalendar, AvailabilityResult, CalendarSource } from '@/modules/agenda/types'
import {
  assertAccepted, assertFree, assertService, availabilityContext, bookAppointment, getAppointment, listAppointments,
  listProfessionals, listServices, lockAppointment, samePatientWarnings, saveAppointment,
} from '../appointments'
import { asCalendarEvent, listCalendarEvents, listCalendarSources } from '../calendarEvents'
import { isUuid } from '../db'
import { lockFollowUp, saveFollowUp } from '../followUps'
import { createOnce, forOrganization, parseBody, type Ctx, type Deps, type Env } from '../http'
import { getPatient } from '../patients'

const MAX_RANGE_DAYS = 31

/** Con la misma escritura que devuelve la API, para poder comparar. */
const instant = (value: string): Instant => new Date(value).toISOString()

const periodSchema = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })

export function periodOf(c: Ctx): { from: Instant; to: Instant } {
  const result = periodSchema.safeParse(c.req.query())
  if (!result.success) throw new HttpProblem('validation', 'Falta el período')
  return { from: instant(result.data.from), to: instant(result.data.to) }
}

/** Filtrar por un identificador que no puede existir no devuelve nada, en vez de fallar. */
const NO_ID = '00000000-0000-0000-0000-000000000000'
const idFilter = (value: string | undefined) => (value === undefined || isUuid(value) ? value : NO_ID)

export function agendaRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()

  routes.get('/professionals', org('appointments.read', (access) => listProfessionals(access)))
  routes.get('/services', org('appointments.read', (access) => listServices(access)))
  routes.get('/calendar-sources', org('appointments.read', (access): Promise<CalendarSource[]> => listCalendarSources(access)))
  routes.get('/calendar-events', org('appointments.read', async (access, c): Promise<AgendaCalendar> => {
    return { events: (await listCalendarEvents(access, periodOf(c))).map(asCalendarEvent), unavailableSources: [] }
  }))

  routes.get('/availability', org('appointments.read', async (access, c): Promise<AvailabilityResult> => {
    const query = c.req.query()
    const days = Math.min(Number(query.days ?? 1), MAX_RANGE_DAYS)
    const durationMin = Number(query.durationMin)
    const dayPart = z.enum(['any', 'morning', 'afternoon']).default('any').safeParse(query.dayPart)
    if (!isLocalDate(query.from) || !Number.isInteger(days) || days < 1 || !(durationMin >= 5 && durationMin <= 720) || !dayPart.success) {
      throw new HttpProblem('validation', 'Revisá la fecha y la duración')
    }
    const range = dayRange(query.from, access.organization.timezone, days)
    const ctx = await availabilityContext(access, query.professionalId ?? '', range.from, range.to, query.excludeAppointmentId)
    return { slots: findSlots({ from: query.from, days, durationMin, dayPart: dayPart.data }, ctx), unavailableSources: [] }
  }))

  routes.get('/appointments', org('appointments.read', (access, c) =>
    listAppointments(access, {
      ...periodOf(c),
      professionalId: idFilter(c.req.query('professionalId')),
      patientId: idFilter(c.req.query('patientId')),
      includeCancelled: c.req.query('includeCancelled') === 'true',
    }),
  ))

  routes.post('/appointments', org('appointments.write', async (access, c) => {
    const { acceptWarnings, followUpId, ...body } = await parseBody(c, appointmentInputSchema)
    const input = { ...body, start: instant(body.start), end: instant(body.end) }
    const id = await createOnce(access, c, async () => {
      if (!followUpId) return bookAppointment(access, input, acceptWarnings)
      // El turno y lo que resuelve se guardan juntos.
      if (!canIn(access.organization, access.roles, 'follow_ups.coordinate')) throw permissionDenied()
      const followUp = await lockFollowUp(access, followUpId)
      if (followUp.patientId !== input.patientId) throw new HttpProblem('validation', 'Ese seguimiento es de otra paciente')
      if (followUp.status !== 'open' && !followUp.interrupted) {
        throw new HttpProblem('validation', 'Ese seguimiento ya no está pendiente. Agendá el turno aparte.')
      }
      const appointmentId = await bookAppointment(access, input, acceptWarnings)
      await saveFollowUp(access, followUp.id, { status: 'scheduled', appointmentId })
      return appointmentId
    })
    return getAppointment(access, id)
  }, 201))

  routes.patch('/appointments/:id', org('appointments.write', async (access, c) => {
    const { acceptWarnings, version, ...body } = await parseBody(c, appointmentPatchSchema)
    const input = { ...body, start: body.start && instant(body.start), end: body.end && instant(body.end) }
    const current = await lockAppointment(access, c.req.param('id') ?? '')
    // Reintento de un cambio que ya se aplicó: devolver lo guardado.
    if (changedFields(current, input).length === 0) return getAppointment(access, current.id)
    if (current.version !== version) {
      throw new HttpProblem('version_mismatch', 'El turno cambió mientras lo editabas', {
        current: await getAppointment(access, current.id),
      })
    }
    if (input.patientId) await getPatient(access, input.patientId)
    await assertService(access, input.serviceId)
    const { next, needsFreeSlot, needsSameDayCheck } = applyChanges(
      current, input, access.organization.timezone, new Date().toISOString(),
    )
    const warnings = needsFreeSlot ? await assertFree(access, next) : []
    if (needsSameDayCheck) warnings.push(...(await samePatientWarnings(access, next)))
    assertAccepted(warnings, acceptWarnings)
    return saveAppointment(access, current, next, 'appointments.update')
  }))

  return routes
}
