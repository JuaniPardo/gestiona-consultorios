import { z } from 'zod'
import { normalizePhone } from '@/core/text'

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Hasta ${max} caracteres`)
    .optional()
    .transform((v) => v || undefined)

export const patientInputSchema = z.object({
  firstName: z.string().trim().min(1, 'Escribí al menos el nombre').max(80, 'Hasta 80 caracteres'),
  lastName: optionalText(80),
  phone: optionalText(24).refine((v) => !v || (normalizePhone(v).length >= 7 && normalizePhone(v).length <= 15), {
    message: 'Revisá el teléfono, parece incompleto',
  }),
  email: optionalText(120).refine((v) => !v || /^\S+@\S+\.\S+$/.test(v), { message: 'Revisá el correo' }),
  administrativeNote: optionalText(500),
})

/** Cuántas fotos de perfil se piden juntas. */
export const MAX_AVATARS = 50

/** La foto ya reducida, en base64. */
export const avatarInputSchema = z.object({
  image: z.base64('No se pudo leer la foto').min(1, 'Falta la foto').max(200_000, 'La foto es demasiado pesada'),
})

export type PatientInput = z.input<typeof patientInputSchema>
