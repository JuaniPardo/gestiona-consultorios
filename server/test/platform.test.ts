import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFakeSupabase } from '../../e2e-api/supabase-falso'
import { supabaseIdentity } from '../src/auth/supabase'
import { admin, at, call, createOrganization, createUser, newKey, withIdentity } from './harness'

const supabase = await startFakeSupabase()
const google = withIdentity(supabaseIdentity({ url: supabase.url, apiKey: 'publicable' }))
afterAll(() => supabase.close())

let root: Awaited<ReturnType<typeof createUser>>
beforeAll(async () => {
  root = await createUser('plataforma')
  await admin.query("INSERT INTO platform_role_assignments VALUES ($1, 'SUPER_ADMIN')", [root.userId])
})

const BASE = '/platform/organizations'
const unique = (name: string) => `${name} ${randomUUID().slice(0, 8)}`
const mail = () => `titular-${randomUUID().slice(0, 8)}@example.com`
const asRoot = (method: string, path: string, body?: unknown) => call(method, path, { token: root.token, body })
const create = (name = unique('Aurora'), email = mail(), isDoctor = true) => asRoot('POST', BASE, { name, email, isDoctor })
const find = async (id: string) => (await asRoot('GET', BASE)).body.find((o: { id: string }) => o.id === id)

async function enter(email: string) {
  const start = await google('POST', '/auth/google/start', { body: { returnTo: 'https://app.prueba.test/ingreso/google' } })
  const code = supabase.issueCode({ email, name: 'Titular Nueva' }, new URL(start.body.url).searchParams.get('code_challenge')!)
  return google('POST', '/auth/google', { body: { code }, cookie: start.cookie!.split(';')[0]! })
}

describe('administración general', () => {
  it('crea un consultorio y su titular entra y agenda, sin tocar la base', async () => {
    const email = mail()
    const name = unique('Estética Ñandú')
    const created = await create(name, ` ${email.toUpperCase()} `)
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name, status: 'active', owners: [], invitation: { email, isDoctor: true } })
    expect(created.body.slug).toMatch(/^estetica-nandu-/)

    const { body } = await enter(email)
    const [membership] = body.session.memberships
    expect(membership).toMatchObject({ organization: { name, modules: ['clinical', 'follow_ups'] }, roles: ['OWNER', 'DOCTOR'] })
    const path = `/organizations/${created.body.id}`
    const services = (await google('GET', `${path}/services`, { token: body.token })).body as { name: string }[]
    expect(services.map((s) => s.name)).toEqual(['Consulta', 'Control'])
    // Sin otra médica de quien copiar el horario, empieza con uno: dentro de él no hay avisos.
    const booked = await google('POST', `${path}/appointments`, {
      token: body.token, key: newKey(), body: { professionalId: membership.professionalId, start: at('10:00'), end: at('10:30'), originalText: 'Ana' },
    })
    expect(booked.status).toBe(201)
    expect((await google('GET', `${path}/patients`, { token: body.token })).body.total).toBe(0)

    const listed = await find(created.body.id)
    expect(listed.owners).toEqual([{ name: 'Titular Nueva', email }])
    expect(listed).not.toHaveProperty('invitation')
  })

  it('crear no le da acceso a quien crea', async () => {
    const { body } = await create()
    for (const path of ['/patients', '/team', '/professionals']) {
      expect((await asRoot('GET', `/organizations/${body.id}${path}`)).status).toBe(403)
    }
    expect((await asRoot('GET', '/session')).body.memberships).toEqual([])
    const own = await create(unique('Propio'), root.email)
    expect(own.status).toBe(422)
    expect(own.body.message).toContain('tu propio correo')
  })

  it('un nombre repetido no crea otro, y un dato inválido no deja nada a medias', async () => {
    const name = unique('Repetido')
    expect((await create(name)).status).toBe(201)
    expect((await create(name.toUpperCase())).body.details.fields).toHaveProperty('name')
    expect((await create('¿?')).status).toBe(422)
    const broken = unique('Roto')
    expect((await create(broken, root.email)).status).toBe(422)
    expect((await admin.query('SELECT 1 FROM organizations WHERE name = $1', [broken])).rowCount).toBe(0)
  })

  it('corregir el correo reemplaza la invitación: la anterior ya no sirve', async () => {
    const wrong = mail()
    const right = mail()
    const { body } = await create(undefined, wrong)
    const path = `${BASE}/${body.id}/owner-invitation`
    expect((await asRoot('PUT', path, { email: right, isDoctor: false })).status).toBe(204)
    expect((await find(body.id)).invitation).toMatchObject({ email: right, isDoctor: false })
    expect((await enter(wrong)).status).toBe(403)
    expect((await enter(right)).body.session.memberships).toMatchObject([{ roles: ['OWNER'] }])
    // Ya tiene titular: desde acá no se puede sumar a nadie más.
    expect((await asRoot('PUT', path, { email: mail(), isDoctor: true })).status).toBe(422)
  })

  it('suspender corta el acceso de todo el equipo y reactivar lo devuelve', async () => {
    const org = await createOrganization('Corvera')
    const titular = await org.member('titular', ['OWNER', 'DOCTOR'])
    const patients = async () => (await call('GET', org.path('/patients'), { token: titular.token })).status
    expect(await patients()).toBe(200)
    expect((await asRoot('PATCH', `${BASE}/${org.id}`, { status: 'suspended' })).status).toBe(204)
    expect(await patients()).toBe(403)
    expect((await find(org.id)).status).toBe('suspended')
    expect((await asRoot('PATCH', `${BASE}/${org.id}`, { status: 'active' })).status).toBe(204)
    expect(await patients()).toBe(200)
    const { rows } = await admin.query("SELECT actor_user_id, changes FROM audit_events WHERE organization_id = $1 AND action = 'platform.set_status' ORDER BY id", [org.id])
    expect(rows).toEqual([
      { actor_user_id: root.userId, changes: { status: ['active', 'suspended'] } },
      { actor_user_id: root.userId, changes: { status: ['suspended', 'active'] } },
    ])
  })

  it('una titular no administra la plataforma, ni sobre su propio consultorio', async () => {
    const org = await createOrganization('Corvera')
    const { token } = await org.member('titular', ['OWNER', 'DOCTOR'])
    const body = { email: mail(), isDoctor: true }
    expect((await call('GET', BASE, { token })).status).toBe(403)
    expect((await call('POST', BASE, { token, body: { name: unique('Otro'), ...body } })).status).toBe(403)
    expect((await call('PUT', `${BASE}/${org.id}/owner-invitation`, { token, body })).status).toBe(403)
    expect((await call('PATCH', `${BASE}/${org.id}`, { token, body: { status: 'suspended' } })).status).toBe(403)
    expect((await asRoot('PATCH', `${BASE}/${randomUUID()}`, { status: 'suspended' })).status).toBe(404)
  })
})

describe('pasar la administración general a otra cuenta', () => {
  /** Como si lo corriera quien administra la base. Se deshace, para no quitarle el rol a las demás pruebas. */
  const transfer = async <T>(email: string, check: (query: (sql: string, params?: unknown[]) => Promise<{ rows: T[] }>) => Promise<void>) => {
    const client = await admin.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT set_platform_admin($1)', [email])
      await check((sql, params) => client.query(sql, params) as never)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  }

  it('deja una sola, conserva lo que tenía en su consultorio y se puede repetir', async () => {
    const org = await createOrganization('Corvera')
    const titular = await org.member('titular', ['OWNER'])
    await transfer<{ user_id: string }>(titular.email.toUpperCase(), async (query) => {
      await query('SELECT set_platform_admin($1)', [titular.email])
      expect((await query('SELECT user_id FROM platform_role_assignments')).rows).toEqual([{ user_id: titular.userId }])
      expect((await query('SELECT 1 FROM membership_roles WHERE membership_id = $1', [titular.membershipId])).rows).toHaveLength(1)
    })
  })

  it('un correo que nunca entró se rechaza sin cambiar nada', async () => {
    await expect(transfer('nadie@example.com', async () => undefined)).rejects.toThrow(/Primero hay que entrar/)
  })

  it('ningún usuario de la app puede hacerlo', async () => {
    const client = await admin.connect()
    try {
      for (const role of ['app_api', 'app_platform', 'app_worker', 'app_gateway']) {
        await client.query(`SET ROLE ${role}`)
        await expect(client.query('SELECT app.set_platform_admin($1)', [root.email])).rejects.toThrow(/permission denied/)
      }
    } finally {
      await client.query('RESET ROLE')
      client.release()
    }
  })
})
