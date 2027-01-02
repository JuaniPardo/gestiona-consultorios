import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Hace de Supabase Auth con Google, solo para pruebas: mismas rutas y respuestas que usa la API, con cuentas inventadas.
 * No reemplaza la prueba con el servicio real.
 */
export interface FakeAccount {
  email: string
  name: string
  verified?: boolean
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url')
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

async function readBody(request: IncomingMessage): Promise<Record<string, string>> {
  let text = ''
  for await (const chunk of request) text += chunk
  return text ? (JSON.parse(text) as Record<string, string>) : {}
}

export async function startFakeSupabase(port = 0, accounts: FakeAccount[] = []) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const codes = new Map<string, { account: FakeAccount; challenge: string }>()
  const sessions = new Map<string, string>()
  const state = { google: true, signedOut: 0 }
  let base = ''

  /** Siempre el mismo para cada correo, también al reiniciar. */
  const subjectOf = (email: string) => `google-de-prueba:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`
  const tokens = (subject: string) => {
    const claims = { iss: base, aud: 'authenticated', sub: subject, exp: Math.floor(Date.now() / 1000) + 3600 }
    const content = `${b64(JSON.stringify({ alg: 'ES256', kid: 'prueba' }))}.${b64(JSON.stringify(claims))}`
    const signature = sign('sha256', Buffer.from(content), { key: privateKey, dsaEncoding: 'ieee-p1363' })
    const refresh = randomUUID()
    sessions.set(refresh, subject)
    return { access_token: `${content}.${b64(signature)}`, refresh_token: refresh }
  }
  /** Como si la persona hubiera elegido esa cuenta en Google. */
  const issueCode = (account: FakeAccount, challenge: string) => {
    const code = randomUUID()
    codes.set(code, { account, challenge })
    return code
  }

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost')
    const path = url.pathname.replace('/auth/v1', '')
    const json = (status: number, body: unknown) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      if (path === '/settings') return json(200, { external: { google: state.google, email: true } })
      if (path === '/.well-known/jwks.json') {
        return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'prueba', alg: 'ES256', use: 'sig' }] })
      }
      if (path === '/authorize') {
        const link = (params: Record<string, string>) => escape(`${url.searchParams.get('redirect_to')}?${new URLSearchParams(params)}`)
        const challenge = url.searchParams.get('code_challenge')!
        return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
          `<h1>Google de prueba</h1>${accounts.map((a) => `<p><a href="${link({ code: issueCode(a, challenge) })}">${escape(a.email)}</a></p>`).join('')}
           <p><a href="${link({ error: 'access_denied', error_description: 'cancelado' })}">Cancelar</a></p>`)
      }
      if (path === '/logout') {
        state.signedOut += 1
        return response.writeHead(204).end()
      }
      if (path === '/token') {
        const body = await readBody(request)
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const subject = sessions.get(body.refresh_token!)
          sessions.delete(body.refresh_token!)
          return subject ? json(200, tokens(subject)) : json(400, { error_code: 'refresh_token_not_found' })
        }
        const entry = codes.get(body.auth_code!)
        if (!entry) return json(404, { error_code: 'flow_state_not_found' })
        if (createHash('sha256').update(body.code_verifier!).digest('base64url') !== entry.challenge) {
          return json(400, { error_code: 'bad_code_verifier' })
        }
        codes.delete(body.auth_code!)
        const { email, name, verified = true } = entry.account
        return json(200, {
          ...tokens(subjectOf(email)),
          user: { email, identities: [{ provider: 'google', identity_data: { email, email_verified: verified, full_name: name } }] },
        })
      }
      return json(404, {})
    })()
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  base = `http://localhost:${(server.address() as AddressInfo).port}/auth/v1`
  return { url: base, state, issueCode, close: () => new Promise((resolve) => server.close(resolve)) }
}

// Ejecutado directamente, queda escuchando para las pruebas en el navegador.
if (process.argv[2] === 'servir') {
  const { url } = await startFakeSupabase(Number(process.argv[3]), [
    { email: 'medica.invitada@example.com', name: 'Lucía Invitada' },
    { email: 'sin.invitacion@example.com', name: 'Cuenta Ajena' },
    { email: 'titular.nueva@example.com', name: 'Valeria Nueva' },
    { email: 'titular.sola@example.com', name: 'Berta Sola' },
  ])
  console.log(`Supabase falso en ${url}`)
}
