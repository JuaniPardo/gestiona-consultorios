import { createRemoteJWKSet, jwtVerify } from 'jose'

/** La dirección es pública: solo vale un pedido firmado por Google para esa cuenta de servicio y este destinatario. */
export function schedulerCheck({ caller, audience }: { caller: string; audience: string }, keysUrl = 'https://www.googleapis.com/oauth2/v3/certs') {
  const keys = createRemoteJWKSet(new URL(keysUrl))
  return async (token: string): Promise<boolean> => {
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience, algorithms: ['RS256'] })
      return payload.email === caller && payload.email_verified === true
    } catch {
      return false
    }
  }
}
