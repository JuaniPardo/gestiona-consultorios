import { z } from 'zod'

const note = z
  .string()
  .trim()
  .max(500, 'Hasta 500 caracteres')
  .optional()
  .transform((v) => v || undefined)

const interval = {
  start: z.iso.datetime(),
  end: z.iso.datetime(),
}

const depositAmountCents = z.number().int().positive('Revisá el monto de la seña').max(100_000_000, 'Revisá el monto de la seña')

const validInterval = (v: { start?: string; end?: string }) => {
  if (!v.start && !v.end) return true
  if (!v.start || !v.end) return false
  const minutes = (Date.parse(v.end) - Date.parse(v.start)) / 60_000
  return minutes >= 5 && minutes <= 12 * 60
}

/** Reserva rápida y completa comparten contrato: solo cambia cuánto se completa. */
export const appointmentInputSchema = z
  .object({
    ...interval,
    professionalId: z.string().min(1),
    originalText: z.string().trim().max(200, 'Hasta 200 caracteres').default(''),
    patientId: z.string().optional(),
    serviceId: z.string().optional(),
    administrativeNote: note,
    contactPreference: z.enum(['whatsapp', 'call', 'none']).optional(),
    /** Pendiente que se resuelve con este turno. */
    followUpId: z.string().optional(),
    deposit: z.enum(['pending', 'received']).default('pending'),
    depositAmountCents: depositAmountCents.optional(),
    /** La persona ya vio las advertencias y decidió seguir. */
    acceptWarnings: z.boolean().default(false),
  })
  .refine(validInterval, { message: 'Revisá la hora y la duración', path: ['end'] })
  .refine((v) => v.deposit === 'received' || v.depositAmountCents === undefined, {
    message: 'Solo un turno señado lleva monto',
    path: ['depositAmountCents'],
  })
  .refine((v) => v.originalText || v.patientId, {
    message: 'Escribí un nombre o elegí una paciente',
    path: ['originalText'],
  })

export type AppointmentInput = z.input<typeof appointmentInputSchema>

/** `null` borra el dato; ausente lo deja como está. `originalText` no se edita. */
export const appointmentPatchSchema = z
  .object({
    version: z.number().int(),
    start: interval.start.optional(),
    end: interval.end.optional(),
    professionalId: z.string().min(1).optional(),
    patientId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    administrativeNote: z.string().trim().max(500, 'Hasta 500 caracteres').nullable().optional(),
    contactPreference: z.enum(['whatsapp', 'call', 'none']).nullable().optional(),
    confirmation: z.enum(['not_requested', 'pending', 'confirmed', 'declined']).optional(),
    deposit: z.enum(['pending', 'received']).optional(),
    depositAmountCents: depositAmountCents.nullable().optional(),
    attention: z.enum(['scheduled', 'waiting', 'in_consultation', 'attended', 'no_show', 'cancelled']).optional(),
    acceptWarnings: z.boolean().default(false),
  })
  .refine(validInterval, { message: 'Revisá la hora y la duración', path: ['end'] })

export type AppointmentPatch = z.input<typeof appointmentPatchSchema>
