import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import { HttpProblem } from '@/core/http/problem'
import type { GoogleAccess, IdentityProvider, Tokens } from './provider'

const unavailable = () =>
  new HttpProblem('provider_unavailable', 'El servicio de ingreso no responde. Probá de nuevo en unos minutos.')

interface TokenReply {
  access_token: string
  refresh_token: string
  user?: { identities?: { provider: string; identity_data?: { email?: string; email_verified?: boolean; full_name?: string; name?: string } }[] }
}

const SETTINGS_MS = 60_000

/**
 * Supabase Auth, por su API HTTP. El navegador solo pasa por Supabase al ir y volver de Google. Solo acepta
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

  const exchange = async (grant: 'password' | 'refresh_token' | 'pkce', body: unknown): Promise<TokenReply | null> => {
    const response = await call(`/token?grant_type=${grant}`, body)
    // 400 y 401: datos incorrectos, cuenta sin confirmar o renovación vencida.
    if (response.status === 400 || response.status === 401 || response.status === 403) return null
    // 404: el código de Google venció o ya se usó.
    if (grant === 'pkce' && response.status === 404) return null
    if (!response.ok) throw unavailable()
    return (await response.json()) as TokenReply
  }
  const toTokens = (data: TokenReply): Tokens => ({ accessToken: data.access_token, refreshToken: data.refresh_token })
  const tokens = async (grant: 'password' | 'refresh_token', body: unknown): Promise<Tokens | null> => {
    const data = await exchange(grant, body)
    return data && toTokens(data)
  }

  const signOut = async ({ accessToken }: { accessToken?: string }) => {
    // Solo esta sesión: salir en la MacBook no cierra el iPhone.
    if (accessToken) await call('/logout?scope=local', {}, accessToken)
  }

  let settings: { google: boolean; until: number } | undefined
  const google: GoogleAccess = {
    // Se consulta en vez de configurarse: al activarlo en Supabase, el botón aparece solo.
    enabled: async () => {
      if (settings && settings.until > Date.now()) return settings.google
      try {
        const response = await fetch(`${base}/settings`, { headers: { apikey: apiKey }, signal: AbortSignal.timeout(5_000) })
        if (!response.ok) return false
        const data = (await response.json()) as { external?: { google?: boolean } }
        settings = { google: data.external?.google === true, until: Date.now() + SETTINGS_MS }
        return settings.google
      } catch {
        return false
      }
    },
    url: (returnTo, challenge) =>
      `${base}/authorize?${new URLSearchParams({
        provider: 'google', redirect_to: returnTo, code_challenge: challenge, code_challenge_method: 's256',
        // Deja elegir la cuenta aunque haya una sola abierta: en el consultorio se comparte la computadora.
        prompt: 'select_account',
      })}`,
    signIn: async (code, verifier) => {
      const data = await exchange('pkce', { auth_code: code, code_verifier: verifier })
      if (!data) return null
      // El correo que comprobó Google, no el de la cuenta de Supabase, que podría ser otro.
      const identity = data.user?.identities?.find((i) => i.provider === 'google')?.identity_data
      if (!identity?.email || identity.email_verified !== true) {
        await signOut({ accessToken: data.access_token }).catch(() => undefined)
        return null
      }
      const email = identity.email.trim().toLowerCase()
      return { tokens: toTokens(data), email, name: (identity.full_name ?? identity.name)?.trim().slice(0, 200) || email }
    },
  }

  return {
    signIn: (email, password) => tokens('password', { email, password }),
    refresh: (refreshToken) => tokens('refresh_token', { refresh_token: refreshToken }),
    signOut,
    google,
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
