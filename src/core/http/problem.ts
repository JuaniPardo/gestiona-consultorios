import type { ApiErrorBody, ApiErrorCode } from './client'

/** Estado HTTP de cada código. Lo comparten la API real y la simulada. */
export const PROBLEM_STATUS = {
  validation: 422,
  unauthenticated: 401,
  permission_denied: 403,
  not_found: 404,
  slot_taken: 409,
  availability_warning: 409,
  version_mismatch: 412,
  possible_duplicate: 409,
  provider_unavailable: 503,
  too_many_attempts: 429,
  server_error: 500,
  network: 503,
} as const satisfies Record<ApiErrorCode, number>

/** Una regla no se cumplió: se responde con este cuerpo, según el contrato. */
export class HttpProblem extends Error {
  readonly body: ApiErrorBody
  constructor(code: ApiErrorCode, message: string, details?: unknown) {
    super(message)
    this.body = { code, message, details }
  }
}

export const permissionDenied = () => new HttpProblem('permission_denied', 'No tenés permiso para ver o hacer esto')
