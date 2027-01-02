import { http } from 'msw'
import { z } from 'zod'
import { hasPlatformPermission } from '@/core/auth/permissions'
import type { Session, User } from '@/core/auth/types'
import type { DemoAccess } from '@/app/demo'
import type { PlatformOrganization } from '@/modules/platform/types'
import { db, DEFAULT_SETTINGS, getSettings } from '../db'
import { resetDemo } from '../seed'
import { DEMO_USERS } from '../seed/build'
import { CORVERA } from '../seed/corvera'
import { authenticate, HttpProblem, parseBody, respond, tokenFor } from './http'

async function sessionOf(user: User): Promise<Session> {
  const rows = await db.memberships.where('userId').equals(user.id).toArray()
  const memberships = await Promise.all(
    rows.map(async ({ organizationId, roles, professionalId }) => ({
      organization: (await db.organizations.get(organizationId))!,
      roles,
      professionalId,
    })),
  )
  return { user, memberships: memberships.filter((m) => m.organization.status === 'active') }
}

const DEMO_ACCESS: DemoAccess = {
  branding: CORVERA.branding,
  accounts: [
    { userId: DEMO_USERS.patricia, name: 'Patricia', role: 'Titular y médica', description: 'Agenda, pacientes y todo lo clínico' },
    { userId: DEMO_USERS.receptionist, name: 'Sofía', role: 'Recepción', description: 'Agenda y datos de contacto' },
    { userId: DEMO_USERS.owner, name: 'Marta', role: 'Titular sin rol clínico', description: 'Agenda y administración, sin historias' },
    { userId: DEMO_USERS.platform, name: 'Juan', role: 'Plataforma', description: 'Instituciones, sin acceso a turnos ni pacientes' },
  ],
}

const settingsSchema = z.object({
  nextWrite: z.enum(['ok', 'reject', 'lost_response']).optional(),
  unavailableSourceIds: z.array(z.string()).optional(),
})

export const sessionHandlers = [
  http.get('*/api/v1/session', ({ request }) => respond(async () => sessionOf(await authenticate(request)))),

  // Acceso simulado: elige una cuenta, sin contraseña. No existe en la API real.
  http.post('*/api/v1/session', ({ request }) =>
    respond(async () => {
      const { userId } = await parseBody(request, z.object({ userId: z.string() }))
      const user = await db.users.get(userId)
      if (!user) throw new HttpProblem('unauthenticated', 'Esa cuenta no existe')
      return { token: tokenFor(user.id), session: await sessionOf(user) }
    }),
  ),

  http.get('*/api/v1/platform/organizations', ({ request }) =>
    respond(async () => {
      const user = await authenticate(request)
      if (!hasPlatformPermission(user.platformRole, 'platform.organizations.manage')) {
        throw new HttpProblem('permission_denied', 'No tenés permiso para ver o hacer esto')
      }
      const [organizations, memberships, users] = await Promise.all([
        db.organizations.toArray(), db.memberships.toArray(), db.users.toArray(),
      ])
      return organizations.map(({ id, slug, name, status }): PlatformOrganization => ({
        id, slug, name, status,
        // Las cuentas de la demo no tienen correo.
        owners: memberships
          .filter((m) => m.organizationId === id && m.roles.includes('OWNER'))
          .map((m) => ({ name: users.find((u) => u.id === m.userId)!.name, email: '' })),
      }))
    }),
  ),

  // ---- Controles exclusivos de la demo
  http.get('*/api/v1/demo/access', () => respond(async () => DEMO_ACCESS)),
  http.get('*/api/v1/demo/settings', () => respond(getSettings)),
  http.patch('*/api/v1/demo/settings', ({ request }) =>
    respond(async () => {
      const value = { ...DEFAULT_SETTINGS, ...(await getSettings()), ...(await parseBody(request, settingsSchema)) }
      await db.meta.put({ key: 'settings', value })
      return value
    }),
  ),
  http.post('*/api/v1/demo/reset', () => respond(resetDemo)),
]
