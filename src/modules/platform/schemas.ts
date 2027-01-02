import { z } from 'zod'
import { normalizeText } from '@/core/text'

/** Parte de la dirección del consultorio (`/o/…`). Sale del nombre y no cambia después. */
export const slugOf = (name: string): string =>
  normalizeText(name).replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '')

export const ownerInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().max(200).pipe(z.email('Escribí un correo válido')),
  isDoctor: z.boolean(),
})
export type OwnerInvitationInput = z.output<typeof ownerInvitationSchema>

export const newOrganizationSchema = ownerInvitationSchema.extend({
  name: z.string().trim().max(120, 'Usá un nombre más corto')
    .refine((name) => slugOf(name).length >= 2, 'Escribí el nombre del consultorio'),
})
export type NewOrganizationInput = z.output<typeof newOrganizationSchema>

export const organizationStatusSchema = z.object({ status: z.enum(['active', 'suspended']) })

export type FieldErrors = Record<string, string>

/** Mensajes por campo, para mostrarlos al lado de cada uno. */
export const fieldErrors = (issues: readonly { path: PropertyKey[]; message: string }[]): FieldErrors =>
  Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]))
