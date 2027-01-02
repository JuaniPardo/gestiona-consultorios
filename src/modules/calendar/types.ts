import type { Instant } from '@/core/time'

/** Cómo se ve la paciente en Google: «María F. · Pendiente» o «Turno reservado». */
export type CalendarProfile = 'reduced' | 'private'

export interface CalendarConnection {
  /** `needs_reconnect`: se quitó el permiso o se borró el calendario en Google. */
  status: 'connected' | 'needs_reconnect'
  /** Cuenta de Google. Puede no ser la que se usa para ingresar. */
  email: string
  calendarName: string
  profile: CalendarProfile
  /** Turnos que todavía no llegaron a Google. */
  pending: number
  /** El último intento falló. Se reintenta solo. */
  failing: boolean
  lastSyncAt?: Instant
}

export interface CalendarConnectionView {
  /** Si esta publicación tiene configurado Google Calendar. */
  available: boolean
  /** Solo se conecta la agenda propia. */
  hasAgenda: boolean
  connection?: CalendarConnection
}
