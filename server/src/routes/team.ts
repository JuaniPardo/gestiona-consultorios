import { Hono } from 'hono'
import type { OrganizationRole } from '@/core/auth/types'
import { HttpProblem } from '@/core/http/problem'
import { invitationSchema, memberStatusSchema } from '@/modules/team/schemas'
import type { Team, TeamInvitation, TeamMember } from '@/modules/team/types'
import type { Access } from '../access'
import { isUuid } from '../db'
import { audit, forOrganization, parseBody, type Deps, type Env } from '../http'

const notFound = () => new HttpProblem('not_found', 'No lo encontramos. Puede que ya haya cambiado.')

async function listTeam({ db, organization, userId }: Access): Promise<Team> {
  const members = await db.query<Omit<TeamMember, 'isSelf'> & { user_id: string }>(
    `SELECT m.id, m.user_id, u.full_name AS name, u.email, m.status,
       ARRAY(SELECT role::text FROM membership_roles r
             WHERE r.organization_id = m.organization_id AND r.membership_id = m.id ORDER BY r.role) AS roles
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = $1 ORDER BY m.status, u.full_name, m.id`,
    [organization.id],
  )
  const invitations = await db.query<{ id: string; email: string; roles: OrganizationRole[]; expires_at: Date }>(
    `SELECT id, email, roles::text[] AS roles, expires_at FROM invitations
     WHERE organization_id = $1 AND accepted_at IS NULL ORDER BY expires_at DESC, id`,
    [organization.id],
  )
  return {
    members: members.rows.map(({ user_id, ...member }) => ({ ...member, isSelf: user_id === userId })),
    invitations: invitations.rows.map(({ expires_at, ...i }) => ({ ...i, expiresAt: expires_at.toISOString() })),
  }
}

export function teamRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()

  routes.get('/team', org('team.manage', listTeam))

  routes.post('/team/invitations', org('team.manage', async (access, c): Promise<TeamInvitation> => {
    const { db, organization, userId } = access
    const { email, roles } = await parseBody(c, invitationSchema)
    const member = await db.query(
      `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = $1 AND lower(u.email) = $2`,
      [organization.id, email],
    )
    if (member.rowCount) {
      const message = 'Esa persona ya está en el equipo'
      throw new HttpProblem('validation', message, { fields: { email: message } })
    }
    const { rows } = await db.query<{ id: string; expires_at: Date }>(
      `INSERT INTO invitations (organization_id, email, roles, invited_by, expires_at)
       VALUES ($1, $2, $3::organization_role[], $4, now() + interval '14 days')
       ON CONFLICT (organization_id, lower(email)) WHERE accepted_at IS NULL
       DO UPDATE SET roles = excluded.roles, invited_by = excluded.invited_by, expires_at = excluded.expires_at
       RETURNING id, expires_at`,
      [organization.id, email, roles, userId],
    )
    const { id, expires_at } = rows[0]!
    await audit(access, 'team.invite', { type: 'invitation', id }, { email, roles })
    return { id, email, roles, expiresAt: expires_at.toISOString() }
  }, 201))

  routes.delete('/team/invitations/:id', org('team.manage', async (access, c) => {
    const id = c.req.param('id')
    if (!isUuid(id)) throw notFound()
    const { rows } = await access.db.query<{ email: string }>(
      'DELETE FROM invitations WHERE organization_id = $1 AND id = $2 AND accepted_at IS NULL RETURNING email',
      [access.organization.id, id],
    )
    if (!rows[0]) throw notFound()
    await audit(access, 'team.cancel_invitation', { type: 'invitation', id }, { email: rows[0].email })
  }))

  routes.patch('/team/members/:id', org('team.manage', async (access, c) => {
    const id = c.req.param('id')
    const { status } = await parseBody(c, memberStatusSchema)
    if (!isUuid(id)) throw notFound()
    const { rows } = await access.db.query<{ user_id: string; status: string }>(
      'SELECT user_id, status FROM memberships WHERE organization_id = $1 AND id = $2 FOR UPDATE',
      [access.organization.id, id],
    )
    if (!rows[0]) throw notFound()
    // Así siempre queda al menos un titular con acceso.
    if (rows[0].user_id === access.userId) throw new HttpProblem('validation', 'No podés suspender tu propia cuenta')
    if (rows[0].status === status) return
    await access.db.query('UPDATE memberships SET status = $3 WHERE organization_id = $1 AND id = $2', [access.organization.id, id, status])
    await audit(access, 'team.set_status', { type: 'membership', id }, { status: [rows[0].status, status] })
  }))

  return routes
}
