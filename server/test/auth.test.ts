import { describe, expect, it } from 'vitest'
import { localIdentity } from '../src/auth/local'
import { attemptLimiter } from '../src/auth/rateLimit'
import { readConfig } from '../src/config'
import { admin, call, createOrganization, PASSWORD } from './harness'

const login = (email: string, password = PASSWORD, ip?: string) => call('POST', '/auth/login', { body: { email, password }, ip })
const cookieOf = (header: string | null) => header!.split(';')[0]!

describe('ingreso', () => {
  it('da un ingreso corto y guarda la renovación donde la página no puede leerla', async () => {
    const org = await createOrganization('Corvera')
    const persona = await org.member('persona', ['OWNER'])
    const reply = await login(` ${persona.email.toUpperCase()} `)
    expect(reply.body.session.memberships[0].organization.id).toBe(org.id)
    expect(reply.cookie).toMatch(/HttpOnly/)
    expect(reply.cookie).toMatch(/SameSite=Strict/)
    expect(reply.cookie).toMatch(/Path=\/api\/v1\/auth/)
    expect((await call('GET', org.path('/patients'), { token: reply.body.token })).status).toBe(200)
    // Lo que renueva no sirve para pedir datos.
    expect((await call('GET', org.path('/patients'), { token: cookieOf(reply.cookie).split('=')[1] })).status).toBe(401)
  })

  it('una cuenta sin alta o suspendida no entra', async () => {
    const org = await createOrganization('Corvera')
    const persona = await org.member('persona', ['OWNER'])
    await admin.query("UPDATE users SET status = 'suspended' WHERE id = $1", [persona.userId])
    for (const email of [persona.email, 'nadie@prueba.test']) {
      const reply = await login(email)
      expect([reply.status, reply.cookie]).toEqual([403, null])
    }
  })

  it('frena los intentos repetidos, sin bloquear a la misma cuenta desde otra conexión', async () => {
    const org = await createOrganization('Corvera')
    const { email } = await org.member('persona', ['OWNER'])
    for (let i = 0; i < 8; i++) expect((await login(email, 'incorrecta', '10.0.0.9')).status).toBe(401)
    expect((await login(email, PASSWORD, '10.0.0.9')).status).toBe(429)
    expect((await login(email, PASSWORD, '10.0.0.10')).status).toBe(200)
  })

  it('la espera termina sola', () => {
    let now = 0
    const limiter = attemptLimiter(1, () => now)
    limiter.fail('a')
    expect(() => limiter.assert('a')).toThrow()
    now = 15 * 60_000 + 1
    expect(() => limiter.assert('a')).not.toThrow()
  })
})

describe('renovar y salir', () => {
  const enter = async () => {
    const org = await createOrganization('Corvera')
    const reply = await login((await org.member('persona', ['OWNER'])).email)
    return { token: reply.body.token as string, cookie: cookieOf(reply.cookie) }
  }

  it('cada renovación vale una sola vez', async () => {
    const { cookie } = await enter()
    const first = await call('POST', '/auth/refresh', { cookie })
    expect((await call('GET', '/session', { token: first.body.token })).status).toBe(200)
    expect((await call('POST', '/auth/refresh', { cookie })).status).toBe(401)
    expect((await call('POST', '/auth/refresh', { cookie: cookieOf(first.cookie) })).status).toBe(200)
  })

  it('salir impide renovar', async () => {
    const { token, cookie } = await enter()
    expect((await call('POST', '/auth/logout', { token, cookie })).status).toBe(204)
    expect((await call('POST', '/auth/refresh', { cookie })).status).toBe(401)
    expect((await call('POST', '/auth/refresh')).status).toBe(401)
  })

  it('un ingreso vencido o de otro servidor no vale', async () => {
    const expired = localIdentity(PASSWORD, -1)
    const { accessToken } = (await expired.signIn('a@prueba.test', PASSWORD))!
    expect(await expired.verify(accessToken)).toBeNull()
    expect((await call('GET', '/session', { token: accessToken })).status).toBe(401)
  })
})

describe('configuración', () => {
  const base = { DATABASE_URL: 'postgres://x', AUTH_LOCAL_PASSWORD: 'secreta-123' }
  it('el ingreso local no arranca en producción', () => {
    expect(readConfig(base).AUTH_PROVIDER).toBe('local')
    expect(() => readConfig({ ...base, NODE_ENV: 'production' })).toThrow(/producción/)
  })
  it('el error no muestra valores', () => {
    expect(() => readConfig({ ...base, AUTH_PROVIDER: 'supabase', AUTH_API_KEY: 'clave-privada' })).toThrow(/^(?!.*clave-privada)/s)
  })
})
