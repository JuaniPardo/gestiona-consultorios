import { z } from 'zod'

export const invitationSchema = z.object({
  email: z.string().trim().toLowerCase().max(200).pipe(z.email('Escribí un correo válido')),
  roles: z.array(z.enum(['OWNER', 'DOCTOR', 'RECEPTIONIST'])).min(1, 'Elegí al menos un rol')
    .transform((roles) => [...new Set(roles)]),
})
export type InvitationInput = z.output<typeof invitationSchema>

export const memberStatusSchema = z.object({ status: z.enum(['active', 'suspended']) })
