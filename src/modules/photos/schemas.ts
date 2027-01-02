import { z } from 'zod'
import { isLocalDate } from '@/core/time'
import { IMAGE_USES, PHOTO_VIEWS, PHOTO_ZONES } from './types'

const id = z.string().min(1)

export const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('encounter'), encounterId: z.string().min(1, 'Elegí la visita') }),
  z.object({ kind: z.literal('photos'), photoIds: z.array(id).min(1, 'Elegí al menos una foto') }),
])

export const decisionSchema = z
  .object({
    use: z.enum(['clinical_documentation', ...IMAGE_USES]),
    decision: z.enum(['granted', 'rejected', 'revoked'], 'Elegí qué decidió'),
    scope: z.union([scopeSchema], 'Elegí qué fotos incluye'),
    evidence: z.string().trim().min(1, 'Indicá el respaldo').max(300, 'Hasta 300 caracteres'),
    expiresOn: z
      .string()
      .optional()
      .transform((v) => v || undefined)
      .refine((v) => v === undefined || isLocalDate(v), 'Elegí una fecha'),
  })
  .refine((v) => v.use !== 'clinical_documentation' || (v.decision === 'granted' && v.scope.kind === 'all'), {
    message: 'La documentación clínica solo registra su fundamento',
    path: ['decision'],
  })
export type DecisionInput = z.input<typeof decisionSchema>

const captureFields = {
  /** Lo que se corroboró en pantalla. Si no coincide con la vinculación, no se guarda. */
  patientId: id,
  encounterId: id,
  zone: z.enum(PHOTO_ZONES),
  view: z.enum(PHOTO_VIEWS),
}

/**
 * La demo nunca recibe una imagen: solo qué ilustración dibujar. Así no hay forma
 * de cargar la foto de una persona real.
 */
export const captureSchema = z.object({ ...captureFields, variant: z.number().int().min(0).max(999) })
export type CaptureInput = z.input<typeof captureSchema>

/** API real: la imagen ya se subió al almacenamiento y acá se la identifica. */
export const savePhotoSchema = z.object({
  ...captureFields,
  uploadId: z.uuid(),
  /** Solo si se eligió de la galería: el día en que se sacó. Sin esto, se sacó recién. */
  takenOn: z.string().refine(isLocalDate, 'Elegí una fecha').optional(),
})
export type SavePhotoInput = z.input<typeof savePhotoSchema>

export const voidSchema = z.object({
  reason: z.string().trim().min(1, 'Escribí el motivo').max(200, 'Hasta 200 caracteres'),
})

export const copySchema = z.object({ use: z.enum(IMAGE_USES) })
