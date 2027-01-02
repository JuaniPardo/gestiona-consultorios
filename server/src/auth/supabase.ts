import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import { HttpProblem } from '@/core/http/problem'
import type { IdentityProvider, Tokens } from './provider'

const unavailable = () =>
  new HttpProblem('provider_unavailable', 'El servicio de ingreso no responde. Probá de nuevo en unos minutos.')

/**
 * Supabase Auth, por su API HTTP. El navegador nunca habla con Supabase. Solo acepta
 * claves de firma asimétricas: la API no guarda ningún secreto capaz de crear ingresos.
 */
export function supabaseIdentity({ url, apiKey }: { url: string; apiKey: string }): IdentityProvider {
  const base = url.replace(/\/$/, '')
  const keys = createRemoteJWKSet(new URL(`${base}/.well-known/jwks.json`), { headers: { apikey: apiKey } })

  const call = async (path: string, body: unknown, accessToken?: string): Promise<Response> => {
    try {
      return await fetch(base + path, {
        method: 'POST',
        headers: {
          apikey: apiKey,
          'Content-Type': 'application/json',
          ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw unavailable()
    }
  }

  const tokens = async (grant: 'password' | 'refresh_token', body: unknown): Promise<Tokens | null> => {
    const response = await call(`/token?grant_type=${grant}`, body)
    // 400 y 401: datos incorrectos, cuenta sin confirmar o renovación vencida.
    if (response.status === 400 || response.status === 401 || response.status === 403) return null
    if (!response.ok) throw unavailable()
    const data = (await response.json()) as { access_token: string; refresh_token: string }
    return { accessToken: data.access_token, refreshToken: data.refresh_token }
  }

  return {
    signIn: (email, password) => tokens('password', { email, password }),
    refresh: (refreshToken) => tokens('refresh_token', { refresh_token: refreshToken }),
    signOut: async ({ accessToken }) => {
      // Solo esta sesión: salir en la MacBook no cierra el iPhone.
      if (accessToken) await call('/logout?scope=local', {}, accessToken)
    },
    verify: async (accessToken) => {
      try {
        const { payload } = await jwtVerify(accessToken, keys, {
          issuer: base,
          audience: 'authenticated',
          algorithms: ['ES256', 'RS256', 'EdDSA'],
        })
        return payload.sub ?? null
      } catch (error) {
        // No poder consultar las claves no es lo mismo que un ingreso inválido.
        if (error instanceof errors.JWKSTimeout || !(error instanceof errors.JOSEError)) throw unavailable()
        return null
      }
    },
  }
}
