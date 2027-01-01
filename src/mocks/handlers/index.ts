import { agendaHandlers } from './agenda'
import { patientHandlers } from './patients'
import { sessionHandlers } from './session'

/** Los módulos nuevos agregan acá sus handlers. */
export const handlers = [...sessionHandlers, ...patientHandlers, ...agendaHandlers]
