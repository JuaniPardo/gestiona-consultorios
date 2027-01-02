import type { Session } from '@/core/auth/types'

/** Quien administra la plataforma empieza ahí. Con una sola institución se entra directo, sin selector. */
export function homePath(session: Session): string {
  if (session.user.platformRole) return '/plataforma'
  if (session.memberships.length === 1) return `/o/${session.memberships[0]!.organization.slug}/agenda`
  return '/instituciones'
}
