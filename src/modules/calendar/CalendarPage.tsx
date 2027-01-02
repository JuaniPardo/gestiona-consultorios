import { Alert, Anchor, Button, Group, Radio, Stack, Text } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { formatLongDate, localDateOf, localTimeOf } from '@/core/time'
import { Page, Section } from '@/shared/Page'
import { ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { useCalendarConnection, useDisconnect, useFinishConnection, useSetProfile, useStartConnection, useSyncNow } from './service'
import type { CalendarConnection, CalendarProfile } from './types'

const messageOf = (error: unknown) => (isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.')

export function CalendarPage() {
  const { can } = useOrganization()
  const { data, error, refetch } = useCalendarConnection()
  const [params, setParams] = useSearchParams()
  const { mutate: finish, ...finishing } = useFinishConnection()
  const code = params.get('code')
  const state = params.get('state')
  const [cancelled] = useState(Boolean(state && !code))
  const handled = useRef(false)

  // De vuelta de Google. El código sirve una sola vez: se saca de la dirección apenas se usa.
  useEffect(() => {
    if (!state || handled.current) return
    handled.current = true
    if (code) finish({ code, state })
    setParams({}, { replace: true })
  }, [code, state, finish, setParams])

  if (!can('connections.manage')) return <NoAccessState />
  const connection = data?.connection
  return (
    <Page title="Google Calendar">
      <Stack maw={560}>
        {cancelled && <Alert color="warning" role="alert">No se completó la conexión con Google. No se cambió nada.</Alert>}
        {finishing.error && <Alert color="danger" role="alert">{messageOf(finishing.error)}</Alert>}
        {code || finishing.isPending ? (
          <LoadingState label="Conectando con Google" />
        ) : !data ? (
          error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingState />
        ) : !connection ? (
          <Connect available={data.available} hasAgenda={data.hasAgenda} />
        ) : connection.status === 'needs_reconnect' ? (
          <>
            <Alert color="warning" title="Google Calendar se desconectó">
              Se quitó el permiso o se borró el calendario en Google. Los turnos siguen guardados acá; al volver a conectar se ponen al día.
            </Alert>
            <Connect available={data.available} hasAgenda={data.hasAgenda} initial={connection.profile} again />
          </>
        ) : (
          <Connected connection={connection} />
        )}
      </Stack>
    </Page>
  )
}

function ProfileChoice({ value, onChange, disabled }: { value: CalendarProfile; onChange: (v: CalendarProfile) => void; disabled?: boolean }) {
  return (
    <Radio.Group label="Cómo se ve cada turno en Google" value={value} onChange={(v) => onChange(v as CalendarProfile)}>
      <Stack gap="sm" mt="sm">
        <Radio value="reduced" disabled={disabled} label="María F. · Pendiente" description="Nombre, inicial del apellido y si confirmó" />
        <Radio value="private" disabled={disabled} label="Turno reservado" description="Sin ningún dato de la paciente" />
      </Stack>
    </Radio.Group>
  )
}

function Connect({ available, hasAgenda, initial = 'reduced', again }: { available: boolean; hasAgenda: boolean; initial?: CalendarProfile; again?: boolean }) {
  const start = useStartConnection()
  const [profile, setProfile] = useState<CalendarProfile>(initial)
  if (!available) return <Text>La conexión con Google Calendar todavía no está activada en esta versión.</Text>
  if (!hasAgenda) return <Text>Solo se puede conectar una agenda propia, y tu cuenta no tiene una.</Text>
  return (
    <>
      {!again && (
        <Text>
          Se crea un calendario nuevo en tu cuenta de Google. Ahí vas a ver los turnos de la app, y lo que anotes aparece acá para completarlo. La app no
          puede ver tus otros calendarios.
        </Text>
      )}
      <ProfileChoice value={profile} onChange={setProfile} disabled={start.isPending} />
      <Text size="sm" c="dimmed">
        La app nunca envía el servicio, el teléfono, las notas ni nada de la historia. El nombre puede verse en las notificaciones del teléfono.{' '}
        <Anchor href={`${import.meta.env.BASE_URL}privacidad.html`}>Política de privacidad</Anchor>
      </Text>
      <HowItWorks />
      {start.error && <Alert color="danger" role="alert">{messageOf(start.error)}</Alert>}
      <Group>
        <Button loading={start.isPending || start.isSuccess} onClick={() => start.mutate(profile)}>
          {again ? 'Volver a conectar' : 'Conectar con Google'}
        </Button>
      </Group>
    </>
  )
}

const HowItWorks = ({ calendarName }: { calendarName?: string }) => (
  <Section title="Para anotar desde Google">
    <Text size="sm">
      Elegí el calendario {calendarName ? `«${calendarName}»` : 'nuevo'} al crear el evento. Lo que esté en otro calendario no llega. En el iPhone podés
      dejarlo como predeterminado en Ajustes, dentro de Calendario.
    </Text>
    <Text size="sm" c="dimmed" mt="xs">
      Llega en unos 5 minutos, o al abrir la agenda, y lo ve todo el equipo. Mover o borrar un evento cambia su turno. No se leen los eventos de todo el
      día ni los marcados como «Disponible».
    </Text>
  </Section>
)

function Connected({ connection }: { connection: CalendarConnection }) {
  const { organization } = useOrganization()
  const { mutate: sync, ...syncing } = useSyncNow()
  const setProfile = useSetProfile()
  const disconnect = useDisconnect()
  const [confirming, setConfirming] = useState(false)
  const { pending, lastSyncAt } = connection
  const tz = organization.timezone

  // Recién conectado puede haber muchos: se siguen enviando por tandas mientras baje la cantidad.
  const sentWith = useRef(Infinity)
  useEffect(() => {
    if (pending === 0) sentWith.current = Infinity
    else if (!syncing.isPending && pending < sentWith.current) {
      sentWith.current = pending
      sync()
    }
  }, [pending, syncing.isPending, sync])

  const error = setProfile.error ?? disconnect.error
  return (
    <>
      <Section title="Conectado" description={`Cuenta ${connection.email}. Buscá el calendario «${connection.calendarName}» en Google Calendar.`}>
        <Text role="status">
          {pending > 0
            ? `${pending === 1 ? 'Falta enviar 1 turno' : `Faltan enviar ${pending} turnos`}.`
            : 'Todos los turnos están al día.'}
          {lastSyncAt && ` Última actualización: ${formatLongDate(localDateOf(lastSyncAt, tz))}, ${localTimeOf(lastSyncAt, tz)}.`}
        </Text>
        {connection.failing && pending > 0 && (
          <Alert color="warning" mt="sm">Google no respondió como se esperaba en el último intento. Se reintenta solo cada pocos minutos.</Alert>
        )}
        {pending > 0 && (
          <Button variant="default" mt="sm" loading={syncing.isPending} onClick={() => sync()}>Enviar ahora</Button>
        )}
      </Section>
      <ProfileChoice value={connection.profile} onChange={(v) => setProfile.mutate(v, { onSuccess: () => (sentWith.current = Infinity) })} disabled={setProfile.isPending} />
      <HowItWorks calendarName={connection.calendarName} />
      {error && <Alert color="danger" role="alert">{messageOf(error)}</Alert>}
      {confirming ? (
        <Alert color="danger" title="¿Desconectar Google Calendar?">
          <Text size="sm" mb="sm">
            Los turnos nuevos dejan de copiarse. Lo que ya está en Google queda ahí: si no lo querés, borrá ese calendario desde Google.
          </Text>
          <Group>
            <Button color="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>Desconectar</Button>
            <Button variant="subtle" onClick={() => setConfirming(false)}>Volver</Button>
          </Group>
        </Alert>
      ) : (
        <Group><Button variant="subtle" color="danger" onClick={() => setConfirming(true)}>Desconectar</Button></Group>
      )}
    </>
  )
}
