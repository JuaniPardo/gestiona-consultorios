import { agendaHandlers } from './agenda'
import { patientHandlers } from './patients'
import { reconciliationHandlers } from './reconciliation'
import { sessionHandlers } from './session'

/** Los módulos nuevos agregan acá sus handlers. */
export const handlers = [...sessionHandlers, ...patientHandlers, ...agendaHandlers, ...reconciliationHandlers]
