import { isApiError } from '@/core/http/client'

export const loginError = (error: unknown): string =>
  isApiError(error, 'network') ? 'No hay conexión. Probá de nuevo.'
  : isApiError(error) ? error.message
  : 'Algo falló. Probá de nuevo.'
