import { Button } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { localTimeOf } from '@/core/time'
import type { ReconciliationEvent } from '../types'
import classes from './table.module.css'

interface EventRowProps {
  event: ReconciliationEvent
  isSaving: boolean
  error: unknown
  onClassify: (as: 'block' | 'appointment' | null) => void
}

/** Evento del calendario que puede no ser una reserva. */
export function EventRow({ event, isSaving, error, onClassify }: EventRowProps) {
  const { timezone } = useOrganization().organization
  const time = localTimeOf(event.start, timezone)
  const name = `${time}, ${event.title}`
  return (
    <tr data-row={event.id} data-pending={!event.classifiedAsBlock || undefined} className={classes.row}>
      <th scope="row" className={classes.time}>
        {time}
        <small>{localTimeOf(event.end, timezone)}</small>
      </th>
      <td className={classes.original}>{event.title}</td>
      <td colSpan={2} className={classes.fixed}>
        {event.classifiedAsBlock
          ? 'Bloqueo. Ese horario no se ofrece.'
          : event.possibleBlock
            ? 'Parece un bloqueo, no una paciente. ¿Qué es?'
            : '¿Es un turno o un bloqueo?'}
        {Boolean(error) && (
          <p role="alert" className={classes.error}>
            {isApiError(error) ? error.message : 'No se pudo guardar. Probá de nuevo.'}
          </p>
        )}
      </td>
      <td className={classes.action}>
        {event.classifiedAsBlock ? (
          <div className={classes.done}>
            <span role="status">
              <strong>Clasificado</strong>
            </span>
            <Button data-undo variant="subtle" px="sm" loading={isSaving} onClick={() => onClassify(null)} aria-label={`Deshacer: ${name}`}>
              Deshacer
            </Button>
          </div>
        ) : (
          <div className={classes.choices}>
            <Button data-save loading={isSaving} onClick={() => onClassify('block')} aria-label={`Es un bloqueo: ${name}`}>
              Es un bloqueo
            </Button>
            <Button variant="default" disabled={isSaving} onClick={() => onClassify('appointment')} aria-label={`Es un turno: ${name}`}>
              Es un turno
            </Button>
          </div>
        )}
      </td>
    </tr>
  )
}
