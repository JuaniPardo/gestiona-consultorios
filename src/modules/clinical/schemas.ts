import { z } from 'zod'
import { isLocalDate } from '@/core/time'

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
})

export const initialSummarySchema = z.object({
  text: required(4000, 'Escribí el resumen'),
  asOf: z.string().refine(isLocalDate, 'Elegí una fecha'),
  source: required(200, 'Indicá de dónde sale la información'),
})
export type InitialSummaryInput = z.input<typeof initialSummarySchema>

export const accessGrantSchema = z.object({ reason: required(200, 'Escribí el motivo') })
