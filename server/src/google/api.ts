import { decodeJwt } from 'jose'

/** Solo permite crear calendarios propios de la app y manejar sus eventos: no deja ver los demás. */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created'

const TIMEOUT_MS = 10_000

/** Respuesta de Google que no es la esperada. Lleva solo el código: el texto puede citar datos del evento. */
export class GoogleError extends Error {
  readonly status: number
  readonly reason: string
  constructor(status: number, reason: string) {
    super(`google ${status} ${reason}`)
    this.status = status
    this.reason = reason
  }
}

export interface GoogleGrant {
  refreshToken: string
  subject: string
  email: string
  accessToken: string
}

/** Lo que la app escribe de un evento. El resto, como el color, es de la persona. */
export interface EventContent {
  summary: string
  description: string
  /** `date: null` quita el «todo el día» si el evento lo tenía. */
  start: { dateTime: string; date?: null }
  end: { dateTime: string; date?: null }
  status: 'confirmed'
  /** Solo en lo que escribe la app: lo anotado en Google queda como estaba. */
  visibility?: 'private'
}

export interface GoogleCalendarEvent {
  id: string
  etag: string
  status?: string
  summary?: string
  description?: string
  visibility?: string
  /** `transparent`: figura como «Disponible» y no ocupa lugar. */
  transparency?: string
  recurringEventId?: string
  start?: { dateTime?: string; date?: string }
  end?: { dateTime?: string; date?: string }
}

export interface EventPage {
  items: GoogleCalendarEvent[]
  nextPageToken?: string
  nextSyncToken?: string
}

export interface GoogleSettings {
  clientId: string
  clientSecret: string
  /** Solo para pruebas: un Google falso. */
  fakeUrl?: string
}

export function createGoogleApi({ clientId, clientSecret, fakeUrl }: GoogleSettings) {
  const url = {
    consent: fakeUrl ? `${fakeUrl}/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: fakeUrl ? `${fakeUrl}/token` : 'https://oauth2.googleapis.com/token',
    revoke: fakeUrl ? `${fakeUrl}/revoke` : 'https://oauth2.googleapis.com/revoke',
    calendars: `${fakeUrl ?? 'https://www.googleapis.com'}/calendar/v3/calendars`,
  }

  const send = async (target: string, init: RequestInit): Promise<unknown> => {
    const response = await fetch(target, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined)
    if (!response) throw new GoogleError(0, 'sin_respuesta')
    const body = (await response.json().catch(() => ({}))) as { error?: string | { errors?: { reason?: string }[] } }
    if (response.ok) return body
    const reason = typeof body.error === 'string' ? body.error : body.error?.errors?.[0]?.reason
    throw new GoogleError(response.status, /^\w{1,60}$/.test(reason ?? '') ? reason! : 'desconocido')
  }
  const form = (target: string, fields: Record<string, string>) => send(target, { method: 'POST', body: new URLSearchParams(fields) })
  const calendar = (token: string, path: string, method = 'GET', body?: unknown, etag?: string) =>
    send(url.calendars + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(etag && { 'If-Match': etag }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const events = (calendarId: string, eventId = '') => `/${encodeURIComponent(calendarId)}/events${eventId && `/${eventId}`}`

  return {
    consentUrl: (returnTo: string, state: string, challenge: string) =>
      `${url.consent}?${new URLSearchParams({
        client_id: clientId, redirect_uri: returnTo, response_type: 'code', scope: `openid email ${CALENDAR_SCOPE}`, state,
        code_challenge: challenge, code_challenge_method: 'S256',
        // Sin «consent», Google no vuelve a dar el permiso duradero a quien ya aceptó una vez.
        access_type: 'offline', prompt: 'select_account consent',
      })}`,

    /** `null` si el código no vale o la persona no aceptó el permiso del calendario. */
    async exchange(code: string, verifier: string, returnTo: string): Promise<GoogleGrant | null> {
      let data
      try {
        data = (await form(url.token, {
          grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: returnTo, client_id: clientId, client_secret: clientSecret,
        })) as { access_token: string; refresh_token?: string; scope?: string; id_token?: string }
      } catch (error) {
        if (error instanceof GoogleError && error.reason === 'invalid_grant') return null
        throw error
      }
      if (!data.refresh_token || !data.id_token || !data.scope?.split(' ').includes(CALENDAR_SCOPE)) return null
      // Llega directo de Google por una conexión cifrada: no hace falta comprobar la firma.
      const { sub, email } = decodeJwt<{ email?: string }>(data.id_token)
      if (!sub || !email) return null
      return { refreshToken: data.refresh_token, accessToken: data.access_token, subject: sub, email }
    },
    accessToken: async (refreshToken: string): Promise<string> => {
      const data = await form(url.token, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret })
      return (data as { access_token: string }).access_token
    },
    revoke: async (refreshToken: string): Promise<void> => void (await form(url.revoke, { token: refreshToken })),

    async calendarExists(token: string, calendarId: string): Promise<boolean> {
      try {
        await calendar(token, `/${encodeURIComponent(calendarId)}`)
        return true
      } catch (error) {
        // Con este permiso, un calendario borrado o ajeno responde una u otra.
        if (error instanceof GoogleError && (error.status === 404 || error.status === 410 || error.reason === 'forbidden')) return false
        throw error
      }
    },
    createCalendar: async (token: string, body: { summary: string; description: string; timeZone: string }): Promise<string> =>
      ((await calendar(token, '', 'POST', body)) as { id: string }).id,

    describeCalendar: async (token: string, calendarId: string, description: string): Promise<void> =>
      void (await calendar(token, `/${encodeURIComponent(calendarId)}`, 'PATCH', { description })),

    /** Con `syncToken` trae solo lo que cambió, incluso lo borrado. Cada repetición llega como un evento aparte. */
    listEvents: async (
      token: string, calendarId: string, query: { syncToken: string } | { timeMin: string; timeMax: string }, pageToken?: string,
    ): Promise<EventPage> => {
      const params = new URLSearchParams({ singleEvents: 'true', maxResults: '2500', ...query, ...(pageToken && { pageToken }) })
      const page = (await calendar(token, `${events(calendarId)}?${params}`)) as Partial<EventPage>
      return { ...page, items: page.items ?? [] }
    },
    getEvent: async (token: string, calendarId: string, id: string) => (await calendar(token, events(calendarId, id))) as GoogleCalendarEvent,
    insertEvent: async (token: string, calendarId: string, id: string, content: EventContent) =>
      (await calendar(token, events(calendarId), 'POST', { id, ...content })) as GoogleCalendarEvent,
    patchEvent: async (token: string, calendarId: string, id: string, content: EventContent, etag: string) =>
      (await calendar(token, events(calendarId, id), 'PATCH', content, etag)) as GoogleCalendarEvent,
    deleteEvent: async (token: string, calendarId: string, id: string): Promise<void> =>
      void (await calendar(token, events(calendarId, id), 'DELETE')),
  }
}
export type GoogleApi = ReturnType<typeof createGoogleApi>
