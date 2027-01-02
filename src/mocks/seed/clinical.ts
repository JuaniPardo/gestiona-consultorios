import { addDays, addMinutes, localDateOf, overlaps, toInstant, weekdayOf, type Instant, type LocalDate } from '@/core/time'
import type {
  ClinicalAlert,
  Encounter,
  InitialSummary,
  PlanRevision,
  PlanStep,
  Procedure,
  ProcedureTemplate,
} from '@/modules/clinical/types'
import type { Appointment } from '@/modules/agenda/types'
import type { FollowUp } from '@/modules/followups/types'
import { DEMO_USERS, type SeedData } from './build'
import { CORVERA, CORVERA_HOURS, HOLIDAYS } from './corvera'

export interface ClinicalSeed {
  encounters: Encounter[]
  initialSummaries: InitialSummary[]
  clinicalAlerts: ClinicalAlert[]
  planRevisions: PlanRevision[]
  procedureTemplates: ProcedureTemplate[]
  followUps: FollowUp[]
}

/** Paciente con el recorrido completo: qué se conversó, qué se acordó y qué se hizo. */
export const STORY_PATIENT_ID = 'pat_001'

type Visit = Pick<Encounter, 'reason' | 'objective' | 'evaluation' | 'procedures' | 'indications'>
interface Template extends Visit {
  next?: Pick<PlanStep, 'title' | 'timeframe'>
}

const procedure = (key: string, name: string, zones: string[], products: Procedure['products'] = []): Procedure => ({
  serviceId: `srv_${key}`, name, zones, products,
})

/**
 * Textos inventados para probar la pantalla. Las cantidades son de relleno: no
 * son una referencia clínica. La médica titular debe reemplazarlos por los suyos.
 */
const TEMPLATES: Record<string, Template> = {
  botox: {
    reason: 'Líneas de expresión en la frente',
    evaluation: 'Líneas dinámicas, sin asimetrías.',
    procedures: [procedure('botox', 'Toxina botulínica', ['Frente', 'Entrecejo'], [{ name: 'Toxina (ejemplo)', amount: 30, unit: 'U' }])],
    indications: 'No masajear la zona ni acostarse por 4 horas.',
    next: { title: 'Reevaluar toxina', timeframe: 'en 4 meses' },
  },
  labios: {
    reason: 'Quiere más definición en los labios',
    evaluation: 'Labio superior con poco volumen.',
    procedures: [procedure('labios', 'Relleno de labios', ['Labio superior', 'Labio inferior'], [{ name: 'Ácido hialurónico (ejemplo)', amount: 1, unit: 'ml' }])],
    indications: 'Frío local y evitar calor intenso por 48 horas.',
    next: { title: 'Control de labios', timeframe: 'en 1 mes' },
  },
  hialuronico: {
    reason: 'Surcos más marcados',
    procedures: [procedure('hialuronico', 'Ácido hialurónico', ['Surco nasogeniano'], [{ name: 'Ácido hialurónico (ejemplo)', amount: 1, unit: 'ml' }])],
    indications: 'Evitar ejercicio intenso por 48 horas.',
  },
  armonizacion: {
    reason: 'Armonización facial',
    objective: 'Un resultado natural.',
    procedures: [procedure('armonizacion', 'Armonización facial', ['Mentón', 'Mandíbula'], [{ name: 'Ácido hialurónico (ejemplo)', amount: 2, unit: 'ml' }])],
    next: { title: 'Segunda etapa de armonización', timeframe: 'en 2 meses' },
  },
  bioestimulador: {
    reason: 'Flacidez leve',
    procedures: [procedure('bioestimulador', 'Bioestimulador', ['Mejillas'], [{ name: 'Bioestimulador (ejemplo)', amount: 1, unit: 'vial' }])],
    next: { title: 'Segunda sesión de bioestimulador', timeframe: 'en 6 semanas' },
  },
  mesoterapia: { reason: 'Piel opaca', procedures: [procedure('mesoterapia', 'Mesoterapia facial', ['Rostro'])] },
  peeling: {
    reason: 'Manchas leves',
    procedures: [procedure('peeling', 'Peeling', ['Rostro'])],
    indications: 'Protector solar todos los días.',
  },
  limpieza: { reason: 'Limpieza de rutina', procedures: [procedure('limpieza', 'Limpieza facial', ['Rostro'])] },
  laser: {
    reason: 'Sesión de depilación',
    procedures: [procedure('laser', 'Depilación láser', ['Axilas'])],
    indications: 'Evitar el sol por una semana.',
    next: { title: 'Próxima sesión de láser', timeframe: 'en 6 semanas' },
  },
  plasma: { reason: 'Piel apagada', procedures: [procedure('plasma', 'Plasma rico en plaquetas', ['Rostro'])] },
  valoracion: {
    reason: 'Primera consulta',
    evaluation: 'Se conversaron opciones. No se hizo ningún procedimiento.',
    procedures: [],
  },
  control: { reason: 'Control', evaluation: 'Buena evolución, sin cambios.', procedures: [] },
}

export function addClinicalData(base: SeedData, todayDate: LocalDate, now: Instant): SeedData & ClinicalSeed {
  const tz = CORVERA.timezone
  const organizationId = CORVERA.id
  const professional = base.professionals[0]!
  const authorId = professional.userId!
  const owned = { organizationId, patientId: STORY_PATIENT_ID }

  const encounterFor = (appointment: Appointment, patientId: string, visit: Visit): Encounter => ({
    id: `enc_${appointment.id}`,
    organizationId,
    patientId,
    professionalId: appointment.professionalId,
    appointmentId: appointment.id,
    occurredAt: appointment.start,
    closedAt: appointment.end,
    reason: visit.reason,
    objective: visit.objective,
    evaluation: visit.evaluation,
    procedures: visit.procedures,
    indications: visit.indications,
  })

  // ---- Recorrido de María Fernández: tres visitas, sin otros turnos pasados suyos
  const usable = (date: LocalDate) =>
    CORVERA_HOURS.some((h) => h.weekday === weekdayOf(date) && h.to >= '16:00') &&
    !HOLIDAYS.some(([holiday]) => holiday === date)
  const storyAppointment = (daysAgo: number, service: string, durationMin: number, text: string): Appointment => {
    let date = addDays(todayDate, -daysAgo)
    while (!usable(date)) date = addDays(date, 1)
    const start = toInstant(date, '15:00', tz)
    const bookedAt = addMinutes(start, -5 * 24 * 60)
    return {
      id: `apt_historia_${service}`, ...owned, professionalId: professional.id, serviceId: `srv_${service}`,
      start, end: addMinutes(start, durationMin), originalText: text, origin: 'google',
      confirmation: 'confirmed', deposit: 'received', depositRecordedAt: bookedAt, attention: 'attended', sync: 'synced', version: 1, createdAt: bookedAt, updatedAt: bookedAt,
    }
  }
  const first = storyAppointment(84, 'valoracion', 30, 'María Fernández valoración')
  const second = storyAppointment(70, 'botox', 30, 'María Botox')
  const third = storyAppointment(35, 'labios', 60, 'María labios')
  const story = [first, second, third]

  const appointments = base.appointments
    .filter((a) => a.patientId !== STORY_PATIENT_ID && !story.some((s) => overlaps(a, s)))
    .concat(story)
  // Su control es el próximo turno identificado que quede por delante, hoy si se puede.
  const upcoming = appointments
    .filter((a) => a.patientId && a.attention === 'scheduled' && a.start > now)
    .sort((a, b) => a.start.localeCompare(b.start))
  const isToday = (a: Appointment) => localDateOf(a.start, tz) === todayDate
  const control = upcoming.filter(isToday).at(-1) ?? upcoming[0]
  if (control) {
    Object.assign(control, { patientId: STORY_PATIENT_ID, serviceId: 'srv_control', originalText: 'María Fernández control' })
  }

  const visits: [Appointment, Visit][] = [
    [first, {
      reason: 'Se ve cansada en las fotos',
      objective: 'Verse descansada sin que se note un cambio brusco.',
      evaluation: 'Líneas marcadas en el tercio superior. Labios finos.',
      procedures: [],
      indications: 'Se llevó la propuesta para pensarla.',
    }],
    [second, {
      reason: 'Primera etapa de armonización',
      evaluation: 'Sin cambios desde la valoración.',
      procedures: [procedure('botox', 'Toxina botulínica', ['Frente', 'Entrecejo', 'Patas de gallo'], [
        { name: 'Toxina (ejemplo)', amount: 44, unit: 'U', lot: 'EJEMPLO-01' },
      ])],
      indications: 'No masajear la zona ni acostarse por 4 horas.',
    }],
    [third, {
      reason: 'Segunda etapa: labios',
      objective: 'Definir el contorno sin sumar mucho volumen.',
      evaluation: 'Conforme con el resultado de la toxina.',
      procedures: [procedure('labios', 'Relleno de labios', ['Labio superior', 'Labio inferior'], [
        { name: 'Ácido hialurónico (ejemplo)', amount: 1, unit: 'ml', lot: 'EJEMPLO-02' },
      ])],
      indications: 'Frío local y evitar calor intenso por 48 horas.',
    }],
  ]
  const encounters = visits.map(([appointment, visit]) => encounterFor(appointment, STORY_PATIENT_ID, visit))

  const toxina: PlanStep = { id: 'paso_toxina', title: 'Toxina en el tercio superior', status: 'agreed' }
  const labios: PlanStep = { id: 'paso_labios', title: 'Relleno de labios', status: 'discussed' }
  const bio: PlanStep = {
    id: 'paso_bio', title: 'Bioestimulador en mejillas', status: 'discussed', note: 'Lo quiere pensar por el costo.',
  }
  const refuerzo: PlanStep = { id: 'paso_refuerzo', title: 'Reevaluar toxina', status: 'agreed', timeframe: 'a los 4 meses' }
  const toxinaDone: PlanStep = { ...toxina, status: 'done', encounterId: encounters[1]!.id }
  const labiosDone: PlanStep = { ...labios, status: 'done', encounterId: encounters[2]!.id }
  const storyPlans: [Encounter, PlanStep[]][] = [
    [encounters[0]!, [toxina, labios, bio]],
    [encounters[1]!, [toxinaDone, { ...labios, status: 'agreed', timeframe: 'en 1 mes' }, bio]],
    [encounters[2]!, [toxinaDone, labiosDone, refuerzo, bio]],
  ]
  const revision = (encounter: Encounter, number: number, steps: PlanStep[]): PlanRevision => ({
    id: `plan_${encounter.patientId}_${number}`, organizationId, patientId: encounter.patientId, revision: number,
    steps, authorId, createdAt: encounter.closedAt, encounterId: encounter.id,
  })
  const planRevisions = storyPlans.map(([encounter, steps], i) => revision(encounter, i + 1, steps))

  // ---- El resto: una visita por turno atendido, con texto según el servicio
  const latest = new Map<string, { encounter: Encounter; template: Template }>()
  for (const appointment of appointments) {
    const { patientId, attention, serviceId } = appointment
    const template = serviceId ? TEMPLATES[serviceId.replace('srv_', '')] : undefined
    if (!patientId || patientId === STORY_PATIENT_ID || attention !== 'attended' || !template) continue
    const encounter = encounterFor(appointment, patientId, template)
    encounters.push(encounter)
    const previous = latest.get(patientId)
    if (!previous || previous.encounter.occurredAt < encounter.occurredAt) latest.set(patientId, { encounter, template })
  }
  for (const { encounter, template } of latest.values()) {
    const [performed] = encounter.procedures
    if (!performed || !template.next) continue
    planRevisions.push(
      revision(encounter, 1, [
        { id: `${encounter.id}_hecho`, title: performed.name, status: 'done', encounterId: encounter.id },
        { id: `${encounter.id}_sigue`, ...template.next, status: 'agreed' },
      ]),
    )
  }

  // ---- Pendientes: vencido, próximo, lejano, delegado y uno cuyo turno se canceló
  const recent = [...latest.values()]
    .filter(({ encounter, template }) => encounter.procedures.length && template.next)
    .sort((a, b) => b.encounter.occurredAt.localeCompare(a.encounter.occurredAt))
  const pending: [inDays: number, responsibleUserId: string][] = [
    [-3, authorId],
    [2, DEMO_USERS.receptionist],
    [20, authorId],
    [3, DEMO_USERS.receptionist],
    [-1, DEMO_USERS.receptionist],
  ]
  const followUps = recent.slice(0, pending.length).map(({ encounter, template }, i): FollowUp => {
    const [inDays, responsibleUserId] = pending[i]!
    const title = template.next!.title
    const kind = title.startsWith('Reevaluar') ? 'reassessment' : title.startsWith('Control') ? 'control' : 'session'
    const id = `seg_00${i + 1}`
    encounter.outcome = { type: 'follow_up', followUpId: id }
    return {
      id, organizationId, patientId: encounter.patientId, encounterId: encounter.id, kind, reason: title,
      reviewOn: addDays(todayDate, inDays), responsibleUserId, status: 'open', version: 1,
      createdAt: encounter.closedAt, updatedAt: encounter.closedAt,
    }
  })
  const dropped = followUps[3]
  if (dropped) {
    const start = toInstant(dropped.reviewOn, '10:00', tz)
    const appointment: Appointment = {
      id: 'apt_cancelado', organizationId, patientId: dropped.patientId, professionalId: professional.id, serviceId: 'srv_control',
      start, end: addMinutes(start, 30), originalText: '', origin: 'app', confirmation: 'declined', deposit: 'pending', attention: 'cancelled',
      sync: 'synced', version: 2, createdAt: dropped.createdAt, updatedAt: dropped.createdAt,
    }
    appointments.push(appointment)
    Object.assign(dropped, { status: 'scheduled', appointmentId: appointment.id })
  }

  const procedureTemplates = Object.values(TEMPLATES).flatMap(({ procedures, indications }) =>
    procedures.map((p): ProcedureTemplate => ({
      id: `plt_${p.serviceId}`, organizationId, serviceId: p.serviceId, name: p.name, zones: p.zones,
      products: p.products.map(({ name, unit }) => ({ name, unit })), indications, version: 1,
    })),
  )

  return {
    ...base,
    procedureTemplates,
    followUps,
    appointments,
    encounters,
    planRevisions,
    initialSummaries: [{
      id: 'sum_001', ...owned, asOf: addDays(todayDate, -90), authorId, recordedAt: first.start,
      text: 'Toxina en la frente hace unos dos años, en otro consultorio. Quedó conforme. No recuerda producto ni cantidad.',
      source: 'Relato de la paciente',
    }],
    clinicalAlerts: [{ id: 'alert_001', ...owned, text: 'Se le forman moretones con facilidad', recordedAt: first.start }],
  }
}
