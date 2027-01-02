import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { newOrganizationSchema, organizationStatusSchema, ownerInvitationSchema, slugOf, type OwnerInvitationInput } from '@/modules/platform/schemas'
import type { PlatformOrganization } from '@/modules/platform/types'
import { isUuid } from '../db'
import { audit, forPlatform, parseBody, type Ctx, type Deps, type Env, type PlatformAccess } from '../http'

const notFound = () => new HttpProblem('not_found', 'No lo encontramos. Puede que ya haya cambiado.')
const invalid = (field: string, message: string) => new HttpProblem('validation', message, { fields: { [field]: message } })

async function list({ db }: PlatformAccess, id?: string): Promise<PlatformOrganization[]> {
  const { rows } = await db.query<Omit<PlatformOrganization, 'invitation'> & { email: string | null; is_doctor: boolean; expires_at: Date }>(
    `SELECT o.id, o.slug, o.name, o.status, w.owners, i.email, 'DOCTOR' = ANY (i.roles) AS is_doctor, i.expires_at
     FROM organizations o
     CROSS JOIN LATERAL (
       SELECT coalesce(json_agg(json_build_object('name', p.name, 'email', p.email) ORDER BY p.name, p.email), '[]') AS owners
       FROM platform_owners() p WHERE p.organization_id = o.id) w
     LEFT JOIN LATERAL (
       SELECT email, roles, expires_at FROM invitations
       WHERE organization_id = o.id AND accepted_at IS NULL ORDER BY expires_at DESC LIMIT 1) i ON json_array_length(w.owners) = 0
     WHERE $1::uuid IS NULL OR o.id = $1 ORDER BY o.name, o.id`,
    [id ?? null],
  )
  return rows.map(({ email, is_doctor, expires_at, ...organization }) => ({
    ...organization,
    ...(email && { invitation: { email, isDoctor: is_doctor, expiresAt: expires_at.toISOString() } }),
  }))
}

/** Hay una sola pendiente por consultorio: volver a invitar reemplaza la anterior. */
async function inviteOwner(access: PlatformAccess, id: string, { email, isDoctor }: OwnerInvitationInput) {
  const { db, userId } = access
  // Al ingresar, nadie acepta una invitación que emitió: avisarlo acá en vez de dejarla sin efecto.
  const self = await db.query('SELECT 1 WHERE lower(current_user_email()) = $1', [email])
  if (self.rowCount) throw invalid('email', 'Es tu propio correo. La cuenta de administración general no puede ser la titular de un consultorio nuevo.')
  const roles = isDoctor ? ['OWNER', 'DOCTOR'] : ['OWNER']
  await db.query('DELETE FROM invitations WHERE organization_id = $1 AND accepted_at IS NULL', [id])
  await db.query(
    `INSERT INTO invitations (organization_id, email, roles, invited_by, expires_at)
     VALUES ($1, $2, $3::organization_role[], $4, now() + interval '14 days')`,
    [id, email, roles, userId],
  )
  await audit({ ...access, organization: { id } }, 'platform.invite_owner', { type: 'organization', id }, { email, roles })
}

export function platformRoutes(deps: Deps) {
  const platform = forPlatform(deps)
  const routes = new Hono<Env>()
  const base = '/platform/organizations'

  const organizationOf = async (access: PlatformAccess, c: Ctx) => {
    const id = c.req.param('orgId')
    const [organization] = isUuid(id) ? await list(access, id) : []
    if (!organization) throw notFound()
    return organization
  }

  routes.get(base, platform('platform.organizations.manage', (access) => list(access)))

  routes.post(base, platform('platform.organizations.manage', async (access, c) => {
    const { name, ...owner } = await parseBody(c, newOrganizationSchema)
    const { rows } = await access.db.query<{ id: string | null }>('SELECT start_organization($1, $2) AS id', [name, slugOf(name)])
    const id = rows[0]?.id
    if (!id) throw invalid('name', 'Ya hay un consultorio con ese nombre o uno casi igual')
    await audit({ ...access, organization: { id } }, 'platform.create_organization', { type: 'organization', id }, { name })
    await inviteOwner(access, id, owner)
    return (await list(access, id))[0]
  }, 201))

  routes.put(`${base}/:orgId/owner-invitation`, platform('platform.organizations.manage', async (access, c) => {
    const owner = await parseBody(c, ownerInvitationSchema)
    const { id, owners } = await organizationOf(access, c)
    // La base también lo impide.
    if (owners.length) throw invalid('email', 'Este consultorio ya tiene titular. El equipo lo maneja esa persona.')
    await inviteOwner(access, id, owner)
  }))

  routes.patch(`${base}/:orgId`, platform('platform.organizations.manage', async (access, c) => {
    const { status } = await parseBody(c, organizationStatusSchema)
    const organization = await organizationOf(access, c)
    const { id } = organization
    if (organization.status === status) return
    await access.db.query('UPDATE organizations SET status = $2 WHERE id = $1', [id, status])
    await audit({ ...access, organization }, 'platform.set_status', { type: 'organization', id }, { status: [organization.status, status] })
  }))

  return routes
}
