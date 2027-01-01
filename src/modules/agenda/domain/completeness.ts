import type { Appointment, Completeness } from '../types'

/** Nivel de completitud de la sección 05. Se calcula, nunca se guarda. */
export function completenessOf(a: Pick<Appointment, 'patientId' | 'serviceId' | 'professionalId'>): Completeness {
  if (!a.patientId) return 'basic'
  return a.serviceId && a.professionalId ? 'complete' : 'identified'
}
