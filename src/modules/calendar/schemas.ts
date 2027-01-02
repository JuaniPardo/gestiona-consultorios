import { z } from 'zod'

/** Pantalla a la que vuelve Google. Tiene que figurar entre las direcciones autorizadas del cliente. */
export const CALENDAR_RETURN_PATH = '/conexion/google-calendar'

const profileSchema = z.enum(['reduced', 'private'])

export const calendarStartSchema = z.object({
  returnTo: z.url({ protocol: /^https?$/ }).refine((url) => URL.parse(url)?.pathname === CALENDAR_RETURN_PATH),
  profile: profileSchema,
})
export const calendarFinishSchema = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(200) })
export const calendarPatchSchema = z.object({ profile: profileSchema })

/** El aviso de vuelta lleva la institución, porque la dirección autorizada es una sola. */
export const calendarState = (slug: string, secret: string) => `${slug}.${secret}`
export const slugOfState = (state: string | null): string | undefined => /^([a-z0-9-]{2,40})\./.exec(state ?? '')?.[1]
