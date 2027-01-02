import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'
import type { IdentityProvider, Tokens } from './provider'

export const localSubject = (email: string) => `local:${email.trim().toLowerCase()}`

const digest = (value: string) => createHash('sha256').update(value).digest()

/**
 * Ingreso para desarrollo y pruebas: una contraseña común para cuentas ficticias.
 * La configuración lo rechaza en producción. Reiniciar la API cierra las sesiones.
 */
export function localIdentity(password: string, accessSeconds = 3600): IdentityProvider {
  const secret = randomBytes(32)
  const live = new Set<string>()

  const sign = (subject: string, use: 'access' | 'refresh', seconds: number, id: string) =>
    new SignJWT({ use })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject)
      .setJti(id)
      .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
      .sign(secret)

  const read = async (token: string, use: 'access' | 'refresh') => {
    try {
      const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })
      return payload.use === use && payload.sub && payload.jti ? { subject: payload.sub, id: payload.jti } : null
    } catch {
      return null
    }
  }

  const issue = async (subject: string): Promise<Tokens> => {
    const id = randomUUID()
    live.add(id)
    return {
      accessToken: await sign(subject, 'access', accessSeconds, randomUUID()),
      refreshToken: await sign(subject, 'refresh', 30 * 24 * 3600, id),
    }
  }

  return {
    signIn: async (email, attempt) =>
      timingSafeEqual(digest(attempt), digest(password)) ? issue(localSubject(email)) : null,
    refresh: async (token) => {
      const session = await read(token, 'refresh')
      // `delete` responde falso si ya se usó: cada renovación vale una sola vez.
      return session && live.delete(session.id) ? issue(session.subject) : null
    },
    signOut: async ({ refreshToken }) => {
      const session = refreshToken ? await read(refreshToken, 'refresh') : null
      if (session) live.delete(session.id)
    },
    verify: async (token) => (await read(token, 'access'))?.subject ?? null,
  }
}
