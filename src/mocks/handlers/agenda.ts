import { http } from 'msw'
import { newId } from '@/core/ids'
import { dayRange, isLocalDate, localDateOf, localTimeOf, nowInstant, type Instant } from '@/core/time'
import { checkInterval, findSlots, nearestSlots, type AvailabilityContext } from '@/modules/agenda/domain/availability'
import { completenessOf } from '@/modules/agenda/domain/completeness'
import { appointmentInputSchema, appointmentPatchSchema } from '@/modules/agenda/schemas'
import type {
  AgendaCalendar,
  Appointment,
  AppointmentView,
  AvailabilityResult,
  AvailabilityWarning,
  CalendarEvent,
  CalendarEventView,
  DayPart,
  SlotTakenDetails,
} from '@/modules/agenda/types'
import { patientName } from '@/modules/patients/types'
import type { z } from 'zod'
import { db, getSettings } from '../db'
import { followUpToSchedule, linkFollowUp } from './followups'
import { authorize, createOnce, exclusive, HttpProblem, parseBody, respond, respondWrite, type Access } from './http'
import { findPatient } from './patients'

/** Ningún turno ni evento dura más que esto; permite buscar por índice de inicio. */
const MAX_SPAN_MS = 24 * 60 * 60 * 1000
const MAX_RANGE_DAYS = 31

const lowerBound = (from: Instant): Instant => new Date(Date.parse(from) - MAX_SPAN_MS).toISOString()

export const appointmentsIn = async (orgId: string, from: Instant, to: Instant): Promise<Appointment[]> => {
  const rows = await db.appointments
    .where('[organizationId+start]')
    .between([orgId, lowerBound(from)], [orgId, to])
    .toArray()
  return rows.filter((a) => a.end > from)
}

const eventsIn = async (orgId: string, from: Instant, to: Instant): Promise<CalendarEvent[]> => {
  const rows = await db.calendarEvents
    .where('[organizationId+start]')
    .between([orgId, lowerBound(from)], [orgId, to])
    .toArray()
  return rows.filter((e) => e.end > from)
}

/** La sincronización con Google se simula: unos segundos después queda al día. */
export const SIMULATED_SYNC_MS = 4_000

export async function toViews(appointments: Appointment[]): Promise<AppointmentView[]> {
  const unique = (ids: (string | undefined)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))]
  const patientList = await db.patients.bulkGet(unique(appointments.map((a) => a.patientId)))
  const serviceList = await db.services.bulkGet(unique(appointments.map((a) => a.serviceId)))
  const patients = new Map(patientList.flatMap((p) => (p ? [[p.id, p] as const] : [])))
  const services = new Map(serviceList.flatMap((s) => (s ? [[s.id, s] as const] : [])))
  return appointments.map((a) => {
    const patient = a.patientId ? patients.get(a.patientId) : undefined
    const settled = a.sync === 'pending' && Date.now() - Date.parse(a.updatedAt) > SIMULATED_SYNC_MS
    return {
      ...a,
      sync: settled ? 'synced' : a.sync,
      completeness: completenessOf(a),
      patient: patient && {
        id: patient.id, firstName: patient.firstName, lastName: patient.lastName, phone: patient.phone,
      },
      serviceName: a.serviceId ? services.get(a.serviceId)?.name : undefined,
    }
  })
}

export const toView = async (appointment: Appointment): Promise<AppointmentView> => (await toViews([appointment]))[0]!

/** Todos los eventos, con el título privado ya oculto para quien no corresponde. */
export async function calendarFor(access: Access, from: Instant, to: Instant) {
  const orgId = access.organization.id
  const sources = await db.calendarSources.where('organizationId').equals(orgId).toArray()
  const events = await eventsIn(orgId, from, to)
  const down = new Set((await getSettings()).unavailableSourceIds)
  const byId = new Map(sources.map((s) => [s.id, s]))
  const views: (CalendarEventView & { visible: boolean })[] = []
  for (const event of events) {
    const source = byId.get(event.sourceId)
    if (!source || source.effect === 'ignore' || down.has(source.id)) continue
    const hidden = source.privateToUserId !== undefined && source.privateToUserId !== access.user.id
    views.push({
      ...event,
      title: hidden ? 'Compromiso' : event.title,
      sourceName: hidden ? 'Calendario privado' : source.name,
      sourceKind: source.kind,
      effect: source.effect,
      visible: source.visible,
    })
  }
  return { views, unavailableSources: sources.filter((s) => down.has(s.id)).map((s) => s.name) }
}

async function professionalOf(orgId: string, id: string) {
  const professional = await db.professionals.get(id)
  if (!professional || professional.organizationId !== orgId) {
    throw new HttpProblem('validation', 'Elegí un profesional de este consultorio')
  }
  return professional
}

async function availabilityContext(
  access: Access,
  professionalId: string,
  from: Instant,
  to: Instant,
  excludeAppointmentId?: string,
): Promise<{ ctx: AvailabilityContext; unavailableSources: string[] }> {
  const orgId = access.organization.id
  const professional = await professionalOf(orgId, professionalId)
  const appointments = await appointmentsIn(orgId, from, to)
  const { views, unavailableSources } = await calendarFor(access, from, to)
  return {
    unavailableSources,
    ctx: {
      timezone: access.organization.timezone,
      workingHours: professional.workingHours,
      appointments: appointments.filter((a) => a.professionalId === professionalId),
      events: views,
      now: nowInstant(),
      excludeAppointmentId,
    },
  }
}

/** Otros turnos vigentes de la misma paciente ese día: puede ser el mismo, anotado dos veces. */
export async function sameDayAppointments(
  access: Access,
  slot: Pick<Appointment, 'start' | 'patientId'> & { id?: string },
): Promise<Appointment[]> {
  if (!slot.patientId) return []
  const tz = access.organization.timezone
  const day = dayRange(localDateOf(slot.start, tz), tz)
  return (await appointmentsIn(access.organization.id, day.from, day.to)).filter(
    (a) => a.id !== slot.id && a.patientId === slot.patientId && a.attention !== 'cancelled',
  )
}

async function samePatientWarnings(access: Access, slot: Parameters<typeof sameDayAppointments>[1]): Promise<AvailabilityWarning[]> {
  const others = await toViews(await sameDayAppointments(access, slot))
  return others.map((a) => ({
    kind: 'same_patient',
    message: `${patientName(a.patient!)} ya tiene turno ese día: ${localTimeOf(a.start, access.organization.timezone)}, ${a.serviceName ?? (a.originalText || 'sin servicio')}`,
  }))
}

const assertAccepted = (warnings: AvailabilityWarning[], acceptWarnings: boolean) => {
  if (warnings.length && !acceptWarnings) {
    throw new HttpProblem('availability_warning', 'Revisá este horario antes de reservar', { warnings })
  }
}

/** Última comprobación, dentro del mismo bloqueo que guarda. Devuelve lo que hay que advertir. */
async function assertFree(
  access: Access,
  slot: Pick<Appointment, 'professionalId' | 'start' | 'end'> & { id?: string },
): Promise<AvailabilityWarning[]> {
  const tz = access.organization.timezone
  const date = localDateOf(slot.start, tz)
  const week = dayRange(date, tz, 7)
  const to = slot.end > week.to ? slot.end : week.to
  const { ctx } = await availabilityContext(access, slot.professionalId, week.from, to, slot.id)
  const { blocked, warnings } = checkInterval(slot, ctx)
  if (blocked) {
    const durationMin = (Date.parse(slot.end) - Date.parse(slot.start)) / 60_000
    const free = findSlots({ from: date, days: 7, durationMin }, ctx)
    const details: SlotTakenDetails = { alternatives: nearestSlots(free, slot.start, tz) }
    throw new HttpProblem('slot_taken', 'Ese horario ya está ocupado', details)
  }
  return warnings
}

export async function assertService(orgId: string, serviceId: string | null | undefined) {
  if (!serviceId) return
  const service = await db.services.get(serviceId)
  if (service?.organizationId !== orgId) throw new HttpProblem('validation', 'Elegí un servicio de este consultorio')
}

/** Cambiar de quién es un turno: nunca si ya se atendió, ni dejándolo sin ningún dato. */
export function assertPatientChange(current: Appointment, patientId: string | undefined) {
  if (current.patientId && (current.attention === 'in_consultation' || current.attention === 'attended')) {
    throw new HttpProblem('validation', 'Ya se registró la atención: no se puede cambiar la paciente')
  }
  if (!patientId && !current.originalText) {
    throw new HttpProblem('validation', 'Este turno no tiene nada anotado: sin paciente no se sabría de quién es. Elegí otra paciente.')
  }
}

/** Comprueba todo lo necesario para reservar y arma el turno, sin guardarlo. Llamar dentro de `exclusive`. */
export async function prepareAppointment(
  access: Access,
  { acceptWarnings, followUpId: _followUpId, ...input }: z.output<typeof appointmentInputSchema>,
): Promise<Appointment> {
  const orgId = access.organization.id
  if (input.patientId) await findPatient(orgId, input.patientId)
  await assertService(orgId, input.serviceId)
  assertAccepted([...(await assertFree(access, input)), ...(await samePatientWarnings(access, input))], acceptWarnings)
  const now = nowInstant()
  return {
    id: newId(), organizationId: orgId, ...input, origin: 'app', confirmation: 'not_requested',
    attention: 'scheduled', sync: 'pending', version: 1, createdAt: now, updatedAt: now,
    depositRecordedAt: input.deposit === 'received' ? now : undefined,
  }
}

export const agendaHandlers = [
  http.get('*/api/v1/organizations/:orgId/professionals', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.read')
      return db.professionals.where('organizationId').equals(organization.id).toArray()
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/services', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.read')
      const services = await db.services.where('organizationId').equals(organization.id).toArray()
      return services.sort((a, b) => a.name.localeCompare(b.name, 'es'))
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/calendar-sources', ({ request, params }) =>
    respond(async () => {
      const { organization, user } = await authorize(request, params.orgId, 'appointments.read')
      const sources = await db.calendarSources.where('organizationId').equals(organization.id).toArray()
      return sources.filter((s) => !s.privateToUserId || s.privateToUserId === user.id)
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/calendar-events', ({ request, params }) =>
    respond(async (): Promise<AgendaCalendar> => {
      const access = await authorize(request, params.orgId, 'appointments.read')
      const query = new URL(request.url).searchParams
      const { views, unavailableSources } = await calendarFor(access, query.get('from')!, query.get('to')!)
      return {
        events: views
          .filter((e) => e.visible)
          .map(({ visible: _visible, ...event }) => event)
          .sort((a, b) => a.start.localeCompare(b.start)),
        unavailableSources,
      }
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/availability', ({ request, params }) =>
    respond(async (): Promise<AvailabilityResult> => {
      const access = await authorize(request, params.orgId, 'appointments.read')
      const query = new URL(request.url).searchParams
      const from = query.get('from')
      const days = Math.min(Number(query.get('days') ?? 1), MAX_RANGE_DAYS)
      const durationMin = Number(query.get('durationMin'))
      if (!isLocalDate(from) || !(days >= 1) || !(durationMin >= 5 && durationMin <= 720)) {
        throw new HttpProblem('validation', 'Revisá la fecha y la duración')
      }
      const range = dayRange(from, access.organization.timezone, days)
      const { ctx, unavailableSources } = await availabilityContext(
        access,
        query.get('professionalId') ?? '',
        range.from,
        range.to,
        query.get('excludeAppointmentId') ?? undefined,
      )
      const dayPart = (query.get('dayPart') ?? 'any') as DayPart
      return { slots: findSlots({ from, days, durationMin, dayPart }, ctx), unavailableSources }
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/appointments', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'appointments.read')
      const query = new URL(request.url).searchParams
      const from = query.get('from')
      const to = query.get('to')
      const patientId = query.get('patientId')
      const professionalId = query.get('professionalId')
      if (!from || !to) throw new HttpProblem('validation', 'Falta el período')
      const rows = patientId
        ? (await db.appointments
            .where('[organizationId+patientId]')
            .equals([organization.id, patientId])
            .toArray()).filter((a) => a.end > from && a.start < to)
        : await appointmentsIn(organization.id, from, to)
      return toViews(
        rows
          .filter((a) => query.get('includeCancelled') === 'true' || a.attention !== 'cancelled')
          .filter((a) => !professionalId || a.professionalId === professionalId)
          .sort((a, b) => a.start.localeCompare(b.start)),
      )
    }),
  ),

  http.post('*/api/v1/organizations/:orgId/appointments', ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorize(request, params.orgId, 'appointments.write')
      const input = await parseBody(request, appointmentInputSchema)
      const saved = await exclusive(async () => {
        const followUp = input.followUpId ? await followUpToSchedule(access, input.followUpId, input.patientId) : undefined
        const appointment = await createOnce(access.organization.id, request, db.appointments, () => {
          if (followUp && !followUp.pending) {
            throw new HttpProblem('validation', 'Ese seguimiento ya no está pendiente. Agendá el turno aparte.')
          }
          return prepareAppointment(access, input)
        })
        // En un reintento el turno ya existe: solo falta asegurar el vínculo.
        if (followUp?.pending) await linkFollowUp(followUp.row, appointment)
        return appointment
      })
      return toView(saved)
    }, 201),
  ),

  http.patch('*/api/v1/organizations/:orgId/appointments/:id', ({ request, params }) =>
    respondWrite(async () => {
      const access = await authorize(request, params.orgId, 'appointments.write')
      const { acceptWarnings, version, ...input } = await parseBody(request, appointmentPatchSchema)
      const orgId = access.organization.id
      const saved = await exclusive(async () => {
        const current = await db.appointments.get(String(params.id))
        if (!current || current.organizationId !== orgId) {
          throw new HttpProblem('not_found', 'No encontramos ese turno')
        }
        const changes = Object.fromEntries(
          Object.entries(input)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => [key, value ?? undefined]),
        ) as Partial<Appointment>
        const pending = (Object.keys(changes) as (keyof Appointment)[]).filter((k) => current[k] !== changes[k])
        // Reintento de un cambio que ya se aplicó: devolver lo guardado.
        if (pending.length === 0) return current
        if (current.version !== version) {
          throw new HttpProblem('version_mismatch', 'El turno cambió mientras lo editabas', {
            current: await toView(current),
          })
        }

        const next: Appointment = { ...current, ...changes }
        if (changes.patientId) await findPatient(orgId, changes.patientId)
        await assertService(orgId, changes.serviceId)
        const moved = pending.some((k) => k === 'start' || k === 'end' || k === 'professionalId')
        const reactivated = current.attention === 'cancelled' && next.attention !== 'cancelled'
        const changesPatient = pending.includes('patientId')
        if (changesPatient) assertPatientChange(current, next.patientId)
        if (next.attention !== 'cancelled') {
          const tz = access.organization.timezone
          const changesDay = localDateOf(next.start, tz) !== localDateOf(current.start, tz)
          const warnings = moved || reactivated ? await assertFree(access, next) : []
          if (changesPatient || changesDay || reactivated) warnings.push(...(await samePatientWarnings(access, next)))
          assertAccepted(warnings, acceptWarnings)
        }
        // Lo que confirmó una persona no vale para otra.
        if (changesPatient && current.patientId && !changes.confirmation) next.confirmation = 'not_requested'
        // Quien confirmó lo hizo para el horario anterior: hay que volver a preguntar.
        if (pending.includes('start') && next.confirmation === 'confirmed' && !changes.confirmation) {
          next.confirmation = 'pending'
        }
        if (next.deposit !== 'received' && changes.depositAmountCents) {
          throw new HttpProblem('validation', 'Solo un turno señado lleva monto')
        }
        if (next.deposit === 'pending') next.depositAmountCents = undefined
        if (pending.includes('deposit')) {
          next.depositRecordedAt = next.deposit === 'received' ? nowInstant() : undefined
        }
        next.version = current.version + 1
        next.updatedAt = nowInstant()
        next.sync = 'pending'
        await db.appointments.put(next)
        return next
      })
      return toView(saved)
    }),
  ),
]
