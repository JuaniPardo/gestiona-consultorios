import { Alert, Anchor } from '@mantine/core'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { useCalendarConnection } from './service'

/** Avisa a quien puede resolverlo que los turnos dejaron de llegar a Google. */
export function ReconnectNotice() {
  const { organization } = useOrganization()
  const { data } = useCalendarConnection()
  if (data?.connection?.status !== 'needs_reconnect') return null
  return (
    <Alert color="warning" title="Google Calendar se desconectó" mb="md">
      Los turnos se guardan igual, pero no llegan a Google.{' '}
      <Anchor component={Link} to={`/o/${organization.slug}/google-calendar`}>Volver a conectar</Anchor>
    </Alert>
  )
}
