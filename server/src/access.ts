import { canIn, type Permission } from '@/core/auth/permissions'
import type { OrganizationRole } from '@/core/auth/types'
import { HttpProblem, permissionDenied } from '@/core/http/problem'
import type { Organization } from '@/core/organization/types'
import { resolveBranding, type PartialBranding } from '@/core/theme/branding'
import { isUuid, type Client } from './db'

export interface Access {
  db: Client
  requestId: string
  userId: string
  organization: Organization
  roles: OrganizationRole[]
  professionalId?: string
}

const unauthenticated = () => new HttpProblem('unauthenticated', 'Volvé a ingresar')

/** Informa a la base quién hace el pedido. Sin esto, las políticas no dejan ver ninguna fila. */
export async function identify(db: Client, subject: string, organizationId = ''): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT set_config('app.user_id', coalesce(app.user_id_for_subject($1)::text, ''), true) AS id,
            set_config('app.organization_id', $2, true)`,
    [subject, organizationId],
  )
  if (!rows[0]?.id) throw unauthenticated()
  return rows[0].id
}

interface OrganizationRow {
  id: string
  slug: string
  name: string
  time_zone: string
  currency: string
  locale: string
  status: Organization['status']
  display_name: string | null
  tagline: string | null
  theme: PartialBranding | null
  modules: Organization['modules']
}

const ORGANIZATION = `o.id, o.slug, o.name, o.time_zone, o.currency, o.locale, o.status, b.display_name, b.tagline, b.theme,
  ARRAY(SELECT module_key FROM organization_modules WHERE organization_id = o.id AND platform_allowed AND org_enabled
        ORDER BY module_key) AS modules`

const toOrganization = (row: OrganizationRow): Organization => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  timezone: row.time_zone,
  currency: row.currency,
  locale: row.locale,
  status: row.status,
  modules: row.modules,
  // Lo que falte de la marca sale del tema neutro.
  branding: resolveBranding({
    monogram: row.name.charAt(0).toUpperCase(),
    ...row.theme,
    displayName: row.display_name ?? row.name,
    tagline: row.tagline ?? undefined,
  }),
})

/** Membresía vigente en la organización ya informada a la base, o `null`. */
export async function activeMembership(db: Client) {
  const { rows } = await db.query<OrganizationRow & { roles: OrganizationRole[]; professional_id: string | null }>(
    `SELECT ${ORGANIZATION},
       ARRAY(SELECT role::text FROM membership_roles r
             WHERE r.organization_id = o.id AND r.membership_id = m.id ORDER BY r.role) AS roles,
       (SELECT p.id FROM professionals p
        WHERE p.organization_id = o.id AND p.membership_id = m.id AND p.active) AS professional_id
     FROM memberships m
     JOIN organizations o ON o.id = m.organization_id
     LEFT JOIN organization_branding b ON b.organization_id = o.id
     WHERE m.organization_id = active_org_id() AND m.id = active_membership_id()`,
  )
  const row = rows[0]
  return row ? { organization: toOrganization(row), roles: row.roles, professionalId: row.professional_id ?? undefined } : null
}

/** Una organización ajena, una inexistente y un permiso que falta responden igual. */
export async function authorize(
  db: Client,
  request: { subject: string; organizationId: string; requestId: string },
  permission: Permission,
): Promise<Access> {
  const known = isUuid(request.organizationId)
  const userId = await identify(db, request.subject, known ? request.organizationId : '')
  const membership = known ? await activeMembership(db) : null
  if (!membership || !canIn(membership.organization, membership.roles, permission)) throw permissionDenied()
  return { db, requestId: request.requestId, userId, ...membership }
}

export async function listOrganizations(db: Client): Promise<Organization[]> {
  const { rows } = await db.query<OrganizationRow>(
    `SELECT ${ORGANIZATION} FROM organizations o
     LEFT JOIN organization_branding b ON b.organization_id = o.id ORDER BY o.name, o.id`,
  )
  return rows.map(toOrganization)
}
