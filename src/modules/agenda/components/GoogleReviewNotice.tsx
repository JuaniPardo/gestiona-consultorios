import { Alert, Button, Group, Text } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { formatRelativeDate, localDateOf, localTimeOf, type Instant } from '@/core/time'
import { useResolveGoogleReview } from '../service'
import type { AppointmentView } from '../types'

/** Lo que llegó de Google y no se puede decidir solo. */
export function GoogleReviewNotice({ appointment: a, onResolved }: { appointment: AppointmentView; onResolved?: (saved: AppointmentView) => void }) {
  const { organization, can } = useOrganization()
  const resolve = useResolveGoogleReview()
  const tz = organization.timezone
  const when = (at: Instant) => `${formatRelativeDate(localDateOf(at, tz), tz).toLowerCase()}, ${localTimeOf(at, tz)}`
  const { googleReview: review } = a
  if (!review) {
    return a.overlaps ? (
      <Alert color="warning" title="Se encima con otra reserva">
        Se anotó en Google en un horario que ya estaba ocupado. Mové o cancelá una de las dos.
      </Alert>
    ) : null
  }
  const moved = review.kind === 'moved'
  const keep = (side: 'app' | 'google') => resolve.mutate({ id: a.id, version: a.version, keep: side }, { onSuccess: onResolved })
  const { error } = resolve
  return (
    <Alert color="warning" title={moved ? 'Cambió de horario en los dos lados' : 'Lo borraron en Google'}>
      <Text size="sm" mb="sm">
        {moved ? '¿Qué horario vale?' : 'Acá no se canceló solo, porque estaba confirmado, señado o con cambios. ¿Qué hacemos?'}
      </Text>
      {can('appointments.write') && (
        <Group gap="sm">
          <Button variant="default" disabled={resolve.isPending} onClick={() => keep('app')}>
            {moved ? `El de la app: ${when(a.start)}` : 'Conservar el turno'}
          </Button>
          <Button variant="default" disabled={resolve.isPending} onClick={() => keep('google')}>
            {moved ? `El de Google: ${when(review.start)}` : 'Cancelar el turno'}
          </Button>
        </Group>
      )}
      {error && (
        <Text size="sm" mt="sm" role="alert">
          {isApiError(error, 'slot_taken')
            ? 'El horario de Google ya está ocupado acá. Dejá el de la app y después movelo.'
            : isApiError(error, 'version_mismatch')
              ? 'Alguien cambió este turno. Revisalo y elegí de nuevo.'
              : isApiError(error) ? error.message : 'No se pudo guardar. Probá de nuevo.'}
        </Text>
      )}
    </Alert>
  )
}
