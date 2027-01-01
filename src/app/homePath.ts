import type { Session } from '@/core/auth/types'

/** Con una sola institución se entra directo, sin selector. */
export function homePath(session: Session): string {
  if (session.memberships.length === 1) return `/o/${session.memberships[0]!.organization.slug}/agenda`
  if (session.memberships.length > 1) return '/instituciones'
  return session.user.platformRole ? '/plataforma' : '/instituciones'
}
