import { z } from 'zod'
import { isLocalDate } from '@/core/time'
import { followUpInputSchema } from '@/modules/followups/schemas'

const required = (max: number, message: string) =>
  z.string().trim().min(1, message).max(max, `Hasta ${max} caracteres`)

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Hasta ${max} caracteres`)
    .optional()
    .transform((v) => v || undefined)

const stepFields = {
  title: required(120, 'Escribí qué paso es'),
  timeframe: optional(60),
  note: optional(500),
}

export const planStepInputSchema = z.object(stepFields)
export type PlanStepInput = z.input<typeof planStepInputSchema>

const stepId = z.string().min(1)

export const planChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), status: z.enum(['discussed', 'agreed']), ...stepFields }),
  z.object({ type: z.literal('edit'), stepId, ...stepFields }),
  z.object({ type: z.literal('move'), stepId, direction: z.enum(['up', 'down']) }),
  z.object({ type: z.literal('set_status'), stepId, status: z.enum(['discussed', 'agreed']) }),
  z.object({ type: z.literal('complete'), stepId, encounterId: z.string().min(1, 'Elegí la visita') }),
  z.object({ type: z.literal('remove'), stepId }),
])
export type PlanChange = z.output<typeof planChangeSchema>
export type PlanChangeInput = z.input<typeof planChangeSchema>

export const planRequestSchema = z.object({
  /** Revisión sobre la que se decidió el cambio. 0 si todavía no hay plan. */
  baseRevision: z.number().int().min(0),
  change: planChangeSchema,
  /** Consulta abierta en la que se decidió. */
  encounterId: z.string().optional(),
})

export const initialSummarySchema = z.object({
  text: required(4000, 'Escribí el resumen'),
  asOf: z.string().refine(isLocalDate, 'Elegí una fecha'),
  source: required(200, 'Indicá de dónde sale la información'),
})
export type InitialSummaryInput = z.input<typeof initialSummarySchema>

export const accessGrantSchema = z.object({ reason: required(200, 'Escribí el motivo') })

export const encounterContentSchema = z.object({
  reason: required(300, 'Escribí el motivo'),
  objective: optional(500),
  evaluation: optional(4000),
  indications: optional(2000),
  procedures: z.array(
    z.object({
      serviceId: z.string().optional(),
      name: required(120, 'Escribí qué se hizo'),
      zones: z.array(required(60, 'Revisá la zona')).max(40),
      products: z.array(
        z.object({
          name: required(120, 'Escribí el producto'),
          amount: z.number('Escribí la cantidad').positive('Tiene que ser mayor que cero').max(100_000, 'Revisá la cantidad'),
          unit: required(20, 'Falta la unidad'),
          lot: optional(60),
        }),
      ).max(40),
    }),
  ).max(20),
})
export type EncounterContentInput = z.input<typeof encounterContentSchema>

/** Borrador: se guarda como esté, incompleto o con errores. */
export const draftContentSchema = z.object({
  reason: z.string().max(10_000),
  objective: z.string().max(10_000),
  evaluation: z.string().max(10_000),
  procedures: z.array(
    z.object({
      id: z.string().min(1),
      serviceId: z.string().optional(),
      name: z.string().max(500),
      zoneOptions: z.array(z.string().max(200)),
      zones: z.array(z.string().max(200)),
      products: z.array(
        z.object({
          id: z.string().min(1),
          name: z.string().max(500),
          amount: z.string().max(50),
          unit: z.string().max(100),
          lot: z.string().max(200),
          previousAmount: z.string().max(200).optional(),
        }),
      ),
      copiedFrom: z.string().optional(),
      reviewed: z.boolean(),
    }),
  ).max(50),
  indications: z.string().max(10_000),
})

export const startEncounterSchema = z.object({ appointmentId: z.string().optional() })

export const saveDraftSchema = z.object({ version: z.number().int(), content: draftContentSchema })

/** HC-04. Las tres salidas. */
export const closeEncounterSchema = z.object({
  version: z.number().int(),
  outcome: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('scheduled'),
      /** Un turno que ya tenía, o los datos para crear uno. */
      appointmentId: z.string().optional(),
      appointment: z
        .object({
          start: z.iso.datetime(),
          end: z.iso.datetime(),
          serviceId: z.string().optional(),
          acceptWarnings: z.boolean().default(false),
        })
        .optional(),
    }).refine((v) => Boolean(v.appointmentId) !== Boolean(v.appointment), { message: 'Elegí un horario' }),
    z.object({ type: z.literal('follow_up'), ...followUpInputSchema.shape }),
    z.object({ type: z.literal('on_demand'), note: optional(300) }),
  ]),
  /** Pasos del plan que se hicieron en esta visita. */
  completedStepIds: z.array(z.string()).default([]),
  /** Pendientes anteriores que esta visita resuelve. */
  resolvedFollowUpIds: z.array(z.string()).default([]),
})
export type CloseEncounterInput = z.input<typeof closeEncounterSchema>

export const amendEncounterSchema = z.object({
  /** Cuántas correcciones había al empezar a escribir esta. */
  baseNumber: z.number().int().min(0),
  content: draftContentSchema,
  reason: required(300, 'Escribí por qué se corrige'),
})
export type AmendEncounterInput = z.input<typeof amendEncounterSchema>

export const templateInputSchema = z.object({
  serviceId: z.string().optional(),
  name: required(120, 'Escribí el procedimiento'),
  zones: z.array(required(60, 'Revisá la zona')).max(40),
  products: z.array(z.object({ name: required(120, 'Escribí el producto'), unit: required(20, 'Falta la unidad') })).max(40),
  indications: optional(2000),
})
export type TemplateInput = z.input<typeof templateInputSchema>

export const alertInputSchema = z.object({ text: required(200, 'Escribí la alerta') })
