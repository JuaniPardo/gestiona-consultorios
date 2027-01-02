import { IS_DEMO } from '../mode'
import { getTransport } from './transport'

export type ApiErrorCode =
  | 'validation'
  | 'unauthenticated'
  | 'permission_denied'
  | 'not_found'
  /** El horario se ocupó. `details`: SlotTakenDetails */
  | 'slot_taken'
  /** Hay advertencias que la persona debe aceptar. `details`: AvailabilityWarningDetails */
  | 'availability_warning'
  /** El registro cambió desde que se abrió. `details.current` trae la versión vigente. */
  | 'version_mismatch'
  /** Ya existe una ficha parecida. `details.candidates` */
  | 'possible_duplicate'
  | 'provider_unavailable'
  /** Demasiados intentos de ingreso. */
  | 'too_many_attempts'
  | 'server_error'
  /** No hubo respuesta: no se sabe si se guardó. Reintentar con la misma clave. */
  | 'network'

export interface ApiErrorBody {
  code: ApiErrorCode
  message: string
  details?: unknown
}

export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly details: unknown

  constructor(status: number, body: ApiErrorBody) {
    super(body.message)
    this.name = 'ApiError'
    this.status = status
    this.code = body.code
    this.details = body.details
  }
}

export const isApiError = (error: unknown, code?: ApiErrorCode): error is ApiError =>
  error instanceof ApiError && (!code || error.code === code)

export const TOKEN_KEY = 'gc:token'
export const authToken = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

/** El ingreso venció y no se pudo renovar. */
export const SESSION_ENDED = 'gc:session-ended'

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  /** Identifica un intento de alta. Reintentar con la misma clave nunca duplica. */
  idempotencyKey?: string
  signal?: AbortSignal
}

export const API_BASE = '/api/v1'

let renewal: Promise<boolean> | undefined

/**
 * Pide otro ingreso corto con la cookie, que el código de la página no puede leer.
 * Varios pedidos vencidos a la vez comparten una sola renovación.
 */
function renewToken(): Promise<boolean> {
  renewal ??= sendOnce('/auth/refresh', { method: 'POST' })
    .then(async (response) => {
      authToken.set(((await response.json()) as { token: string }).token)
      return true
    })
    .catch((error: unknown) => {
      // Sin conexión o con el proveedor caído no se cierra la sesión: se puede reintentar.
      if (!isApiError(error, 'unauthenticated')) throw error
      authToken.clear()
      window.dispatchEvent(new Event(SESSION_ENDED))
      return false
    })
    .finally(() => {
      renewal = undefined
    })
  return renewal
}

/** Un 401 significa que nada se guardó, así que repetir el pedido es seguro. */
async function send(path: string, options: RequestOptions): Promise<Response> {
  const token = authToken.get()
  try {
    return await sendOnce(path, options)
  } catch (error) {
    if (IS_DEMO || path.startsWith('/auth/') || !isApiError(error, 'unauthenticated')) throw error
    // Otra pestaña, u otro pedido, pudo haberlo renovado mientras tanto.
    const renewed = (authToken.get() && authToken.get() !== token) || (await renewToken())
    if (!renewed) throw error
    return sendOnce(path, options)
  }
}

/** Envía la solicitud y traduce los errores. Devuelve la respuesta ya correcta, sin leer. */
async function sendOnce(path: string, options: RequestOptions): Promise<Response> {
  const url = new URL(API_BASE + path, window.location.origin)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }
  const headers = new Headers({ Accept: 'application/json' })
  const token = authToken.get()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey)

  let response: Response
  try {
    const transport = await getTransport()
    response = await transport(
      new Request(url, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal,
      }),
    )
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new ApiError(0, { code: 'network', message: 'No hubo respuesta. Lo que escribiste sigue acá.' })
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(response.status, body?.code ? body : { code: 'server_error', message: 'Algo falló. Probá de nuevo.' })
  }
  return response
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options)
  if (response.status === 204) return undefined as T
  return (await response.json().catch(() => null)) as T
}

/**
 * Pide o sube un archivo con una dirección temporal que entregó la API. Va directo al
 * almacenamiento: sin la sesión y sin dejar copia en el navegador.
 */
export async function transfer(url: string, init: Pick<RequestInit, 'method' | 'body' | 'headers' | 'signal'> = {}): Promise<Response> {
  const response = await fetch(url, { ...init, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }).catch((error: unknown) => {
    if (init.signal?.aborted) throw error
    throw new ApiError(0, { code: 'network', message: 'No hubo respuesta. Probá de nuevo.' })
  })
  if (!response.ok) throw new ApiError(response.status, { code: 'provider_unavailable', message: 'No se pudo llegar a la foto. Probá de nuevo.' })
  return response
}

/** Demo: la API simulada entrega el archivo en la misma respuesta. */
export const requestFile = async (path: string, options: RequestOptions = {}): Promise<Blob> =>
  (await send(path, options)).blob()
