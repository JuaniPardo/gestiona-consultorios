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

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  /** Identifica un intento de alta. Reintentar con la misma clave nunca duplica. */
  idempotencyKey?: string
  signal?: AbortSignal
}

export const API_BASE = '/api/v1'

/** Envía la solicitud y traduce los errores. Devuelve la respuesta ya correcta, sin leer. */
async function send(path: string, options: RequestOptions): Promise<Response> {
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

/** Para archivos privados: viajan con la sesión, nunca con una dirección pública. */
export const requestFile = async (path: string, options: RequestOptions = {}): Promise<Blob> =>
  (await send(path, options)).blob()
