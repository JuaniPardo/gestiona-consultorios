import { Alert, Anchor, Text } from '@mantine/core'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { formatLongDate, localDateOf, localTimeOf } from '@/core/time'
import { Sheet } from '@/shared/Sheet'
import { ErrorState, LoadingState } from '@/shared/states'
import { GOOGLE_PROFILE } from '../domain/googleProjection'
import { useGoogleEvent } from '../service'
import type { GoogleEvent } from '../types'
import classes from './GoogleEventSheet.module.css'

interface GoogleEventSheetProps {
  appointmentId: string | null
  onClose: () => void
}

/** Cómo queda el turno en el Google simulado, y cuántas veces se lo tocó. */
export function GoogleEventSheet({ appointmentId, onClose }: GoogleEventSheetProps) {
  const { data, error, refetch } = useGoogleEvent(appointmentId)
  return (
    <Sheet opened={appointmentId !== null} onClose={onClose} title="En Google Calendar">
      <Text size="sm" c="dimmed">
        Es un Google simulado: ningún dato sale de este dispositivo.
      </Text>
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <>
          {data.pending && (
            <Alert color="info" role="status">
              Enviando el último cambio a Google.
            </Alert>
          )}
          {data.event ? <EventCard event={data.event} /> : <Text>Todavía no llegó a Google.</Text>}
        </>
      )}
      {GOOGLE_PROFILE === 'reduced' && (
        <Alert color="warning" title="Supuesto por confirmar">
          Google muestra el nombre y la inicial del apellido, sin el servicio. El texto original queda guardado en la app.
        </Alert>
      )}
    </Sheet>
  )
}

function EventCard({ event }: { event: GoogleEvent }) {
  const { timezone } = useOrganization().organization
  const updates = event.history.filter((v) => v.by === 'app').length
  return (
    <>
      <article className={classes.event}>
        <h3>{event.status === 'cancelled' ? <s>{event.summary}</s> : event.summary}</h3>
        <p>
          {formatLongDate(localDateOf(event.start, timezone))}, {localTimeOf(event.start, timezone)} a{' '}
          {localTimeOf(event.end, timezone)}
        </p>
        {event.description && (
          <div className={classes.description}>
            {event.description.split('\n').map((line, i) =>
              line.startsWith('/o/') ? (
                <Anchor key={i} component={Link} to={line}>
                  Abrir el turno en la app
                </Anchor>
              ) : (
                <span key={i}>{line}</span>
              ),
            )}
          </div>
        )}
      </article>
      <section>
        <h3 className={classes.subtitle}>
          Un solo evento, {updates === 0 ? 'sin cambios de la app' : updates === 1 ? 'actualizado 1 vez' : `actualizado ${updates} veces`}
        </h3>
        <ol className={classes.history}>
          {event.history.map((version, i) => (
            <li key={i}>
              <strong>{version.summary}</strong>
              <span>{version.by === 'google' ? 'Escrito en Google' : 'Escrito por la app'}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}
