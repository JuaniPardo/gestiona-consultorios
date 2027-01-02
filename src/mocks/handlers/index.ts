import { agendaHandlers } from './agenda'
import { clinicalHandlers } from './clinical'
import { encounterHandlers } from './encounters'
import { followUpHandlers } from './followups'
import { patientHandlers } from './patients'
import { photoHandlers } from './photos'
import { reconciliationHandlers } from './reconciliation'
import { sessionHandlers } from './session'

/** Los módulos nuevos agregan acá sus handlers. */
export const handlers = [
  ...sessionHandlers, ...patientHandlers, ...agendaHandlers, ...reconciliationHandlers, ...clinicalHandlers,
  ...encounterHandlers, ...followUpHandlers,
  ...photoHandlers,
]
