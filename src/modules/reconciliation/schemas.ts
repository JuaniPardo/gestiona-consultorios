import { z } from 'zod'

/** Sin servicio, el turno queda identificado. Nunca incluye la confirmación. */
export const completionSchema = z.object({
  version: z.number().int(),
  patientId: z.string().min(1),
  serviceId: z.string().min(1).optional(),
  /** Ya vio que la paciente tiene otro turno ese día y decidió mantener ambos. */
  acceptSameDay: z.boolean().default(false),
})

export type Completion = z.input<typeof completionSchema>

export const unlinkSchema = z.object({
  version: z.number().int(),
  /** Servicio que ya estaba elegido antes de vincular a la paciente. */
  serviceId: z.string().min(1).optional(),
})
/** Google y la app no coinciden. `google` acepta lo de allá: mover, o cancelar si lo borraron. */
export const googleReviewSchema = z.object({ version: z.number().int(), keep: z.enum(['app', 'google']) })

export const classificationSchema = z.object({ as: z.enum(['block', 'appointment']) })
export const aliasesSchema = z.object({
  aliases: z.array(z.string().trim().min(2, 'Al menos dos letras').max(40, 'Hasta 40 letras')).max(20, 'Hasta 20 por servicio'),
})
