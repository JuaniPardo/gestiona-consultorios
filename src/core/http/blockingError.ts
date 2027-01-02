import { isApiError } from './client'

/**
 * Error que impide mostrar la pantalla. Si falla una actualización, se sigue viendo lo último que llegó;
 * si se perdió el permiso, no.
 */
export const blockingError = ({ data, error }: { data: unknown; error: unknown }): unknown =>
  error && (data === undefined || isApiError(error, 'permission_denied')) ? error : null
