import { z } from 'zod'
import { isLocalDate } from '@/core/time'

const reviewOn = z.string().refine(isLocalDate, 'Elegí una fecha')
const version = z.number().int()

export const followUpInputSchema = z.object({
  kind: z.enum(['control', 'session', 'reassessment']),
  reason: z.string().trim().min(1, 'Escribí para qué').max(300, 'Hasta 300 caracteres'),
  reviewOn,
  responsibleUserId: z.string().min(1, 'Elegí quién se ocupa'),
})
export type FollowUpInput = z.input<typeof followUpInputSchema>

export const followUpActionSchema = z.discriminatedUnion('action', [
  /** Cambiar la fecha también vuelve a abrir lo resuelto o lo que perdió su turno. */
  z.object({ action: z.literal('reschedule'), version, reviewOn }),
  z.object({ action: z.literal('resolve'), version }),
  /** La paciente ya tenía un turno: se usa ese. */
  z.object({ action: z.literal('link'), version, appointmentId: z.string().min(1) }),
])
export type FollowUpAction = z.input<typeof followUpActionSchema>
