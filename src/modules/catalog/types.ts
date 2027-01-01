import type { WorkingHours } from '@/core/organization/types'

export interface Professional {
  id: string
  organizationId: string
  userId?: string
  name: string
  workingHours: WorkingHours[]
}

/** Servicio reservable. Lo realmente realizado pertenece a la historia clínica. */
export interface Service {
  id: string
  organizationId: string
  name: string
  durationMin: number
  /** Abreviaturas y formas de escribirlo. Diccionario editable por organización. */
  aliases: string[]
}
