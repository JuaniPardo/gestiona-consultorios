import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { startFakeSupabase, type FakeAccount } from '../../e2e-api/supabase-falso'
import { supabaseIdentity } from '../src/auth/supabase'
import { admin, as, at, call, createOrganization, createUser, newKey, withIdentity, type Role } from './harness'

const supabase = await startFakeSupabase()
const google = withIdentity(supabaseIdentity({ url: supabase.url, apiKey: 'publicable' }))
afterAll(() => supabase.close())

const RETURN = 'https://app.prueba.test/ingreso/google'
const person = (name: string): FakeAccount => ({ name, email: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com` })

/** Va a Google, elige la cuenta y vuelve. */
async function enter(account: FakeAccount) {
  const start = await google('POST', '/auth/google/start', { body: { returnTo: RETURN } })
  const challenge = new URL(start.body.url).searchParams.get('code_challenge')!
  const code = supabase.issueCode(account, challenge)
  const cookie = start.cookie!.split(';')[0]!
  return { reply: await google('POST', '/auth/google', { body: { code }, cookie }), code, cookie }
}

async function clinic() {
  const org = await createOrganization('Corvera')
  const titular = await org.member('titular', ['OWNER', 'DOCTOR'])
  const team = as(org, titular)
  const invite = (email: string, roles: Role[]) => team.post('/team/invitations', { email, roles })
  return { org, titular, team, invite }
}

describe('ingreso con Google', () => {
  it('se ofrece solo si está activado', async () => {
    expect((await google('GET', '/auth/options')).body).toEqual({ google: true })
    expect((await call('GET', '/auth/options')).body).toEqual({ google: false })
    expect((await call('POST', '/auth/google/start', { body: { returnTo: RETURN } })).status).toBe(503)
  })

  it('una cuenta sin invitación no entra ni queda registrada', async () => {
    const account = person('Ajena')
    const closed = supabase.state.signedOut
    const { reply } = await enter(account)
    expect(reply.status).toBe(403)
    expect(reply.body.message).toContain(account.email)
    expect(reply.cookie).not.toMatch(/gc_refresh/)
    expect(supabase.state.signedOut).toBe(closed + 1)
    expect((await admin.query('SELECT 1 FROM users WHERE email = $1', [account.email])).rowCount).toBe(0)
  })

  it('una invitada entra con su rol, y después sin volver a invitarla', async () => {
    const { org, team, invite } = await clinic()
    const account = person('Recepcion')
    expect((await invite(` ${account.email.toUpperCase()} `, ['RECEPTIONIST'])).status).toBe(201)
    const { reply } = await enter(account)
    expect(reply.status).toBe(200)
    expect(reply.cookie).toMatch(/gc_refresh=.*HttpOnly/)
    expect(reply.body.session.user.name).toBe('Recepcion')
    expect(reply.body.session.memberships).toMatchObject([{ organization: { id: org.id }, roles: ['RECEPTIONIST'] }])
    const token = reply.body.token as string
    expect((await google('GET', org.path('/patients'), { token })).status).toBe(200)
    expect((await google('GET', org.path('/team'), { token })).status).toBe(403)
    expect((await team.get('/team')).body.invitations).toEqual([])
    expect((await enter(account)).reply.status).toBe(200)
  })

  it('una médica invitada recibe su agenda con el horario del consultorio', async () => {
    const { org, titular, invite } = await clinic()
    const account = person('Medica')
    await invite(account.email, ['DOCTOR'])
    const { token, session } = (await enter(account)).reply.body
    const { professionalId } = session.memberships[0]
    const reply = await google('POST', org.path('/appointments'), {
      token, key: newKey(), body: { professionalId, start: at('10:00'), end: at('10:30'), originalText: 'Ana' },
    })
    expect(reply.status).toBe(201)
    // Recepción sigue abriendo la agenda de siempre.
    const professionals = (await google('GET', org.path('/professionals'), { token })).body as { id: string }[]
    expect(professionals.map((p) => p.id)).toEqual([titular.professionalId, professionalId])
  })

  it('no alcanza con un correo sin comprobar, una invitación vencida, o de quien ya no es titular', async () => {
    const { titular, invite } = await clinic()
    const unverified = { ...person('Falsa'), verified: false }
    await invite(unverified.email, ['OWNER'])
    expect((await enter(unverified)).reply.status).toBe(401)
    const late = person('Tarde')
    await invite(late.email, ['OWNER'])
    await admin.query('UPDATE invitations SET expires_at = now() WHERE email = $1', [late.email])
    expect((await enter(late)).reply.status).toBe(403)
    const orphan = person('Huerfana')
    await invite(orphan.email, ['OWNER'])
    await admin.query("UPDATE memberships SET status = 'suspended' WHERE id = $1", [titular.membershipId])
    expect((await enter(orphan)).reply.status).toBe(403)
  })

  it('no toma la cuenta de otra persona que ya usa ese correo', async () => {
    const { invite } = await clinic()
    const existing = await createUser('existente')
    await invite(existing.email, ['OWNER'])
    expect((await enter({ name: 'Otra', email: existing.email })).reply.status).toBe(403)
    expect((await call('GET', '/session', { token: existing.token })).body.memberships).toEqual([])
  })

  it('el código sirve una vez y solo en el navegador que empezó', async () => {
    const { invite } = await clinic()
    const account = person('Una')
    await invite(account.email, ['RECEPTIONIST'])
    const { code, cookie } = await enter(account)
    expect((await google('POST', '/auth/google', { body: { code }, cookie })).status).toBe(401)
    const other = supabase.issueCode(account, createHash('sha256').update('de otro').digest('base64url'))
    for (const cookie of [undefined, `gc_google=${randomBytes(32).toString('base64url')}`]) {
      expect((await google('POST', '/auth/google', { body: { code: other }, cookie })).status).toBe(401)
    }
  })

  it('la vuelta es siempre a la pantalla de ingreso', async () => {
    const { body, cookie } = await google('POST', '/auth/google/start', { body: { returnTo: RETURN } })
    const url = new URL(body.url)
    expect([url.searchParams.get('provider'), url.searchParams.get('redirect_to')]).toEqual(['google', RETURN])
    expect(cookie).toMatch(/HttpOnly/)
    expect(body.url).not.toContain(cookie!.split(';')[0]!.split('=')[1])
    for (const returnTo of ['javascript:alert(1)', 'https://app.prueba.test/otra', 'nada']) {
      expect((await google('POST', '/auth/google/start', { body: { returnTo } })).status).toBe(422)
    }
  })
})

describe('equipo', () => {
  it('solo el titular invita, y nadie ve el equipo de otra institución', async () => {
    const { org, team } = await clinic()
    for (const role of ['DOCTOR', 'RECEPTIONIST'] as const) {
      const member = as(org, await org.member(role.toLowerCase(), [role]))
      expect((await member.get('/team')).status).toBe(403)
      expect((await member.post('/team/invitations', { email: 'a@example.com', roles: ['OWNER'] })).status).toBe(403)
    }
    expect((await team.get('/team')).body.members).toHaveLength(3)
    const other = await clinic()
    expect((await call('GET', org.path('/team'), { token: other.titular.token })).status).toBe(403)
  })

  it('volver a invitar reemplaza, y se puede cancelar', async () => {
    const { team, invite } = await clinic()
    const { email } = person('Cambia')
    await invite(email, ['OWNER'])
    const { id } = (await invite(email, ['RECEPTIONIST'])).body
    expect((await team.get('/team')).body.invitations).toMatchObject([{ id, email, roles: ['RECEPTIONIST'] }])
    const other = await clinic()
    expect((await other.team.delete(`/team/invitations/${id}`)).status).toBe(404)
    expect((await team.delete(`/team/invitations/${id}`)).status).toBe(204)
    expect((await team.delete(`/team/invitations/${id}`)).status).toBe(404)
    expect((await enter({ name: 'Cambia', email })).reply.status).toBe(403)
  })

  it('rechaza datos inválidos y a quien ya está', async () => {
    const { titular, invite } = await clinic()
    expect((await invite('sin-arroba', ['OWNER'])).status).toBe(422)
    expect((await invite('a@example.com', [])).status).toBe(422)
    expect((await invite(titular.email, ['OWNER'])).body.details.fields.email).toMatch(/ya está/)
  })

  it('suspender corta el acceso en el acto, se puede deshacer y nadie se suspende a sí mismo', async () => {
    const { org, team, titular } = await clinic()
    const member = await org.member('recepcion', ['RECEPTIONIST'])
    const path = `/team/members/${member.membershipId}`
    expect((await team.patch(path, { status: 'suspended' })).status).toBe(204)
    expect((await as(org, member).get('/patients')).status).toBe(403)
    expect((await team.patch(path, { status: 'active' })).status).toBe(204)
    expect((await as(org, member).get('/patients')).status).toBe(200)
    expect((await team.patch(`/team/members/${titular.membershipId}`, { status: 'suspended' })).status).toBe(422)
    const other = await clinic()
    expect((await other.team.patch(path, { status: 'suspended' })).status).toBe(404)
  })
})
