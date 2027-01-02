import { ActionIcon, Alert, Anchor, Button, Menu, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { Ellipsis } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { formatPhone, normalizePhone } from '@/core/text'
import { formatRelativeDate, isLocalDate, localDateOf, localTimeOf, today } from '@/core/time'
import { useBooking } from '@/modules/agenda/booking/BookingProvider'
import { useOpenEncounters } from '@/modules/clinical/service'
import { patientName } from '@/modules/patients/types'
import { Chip, ChipGroup } from '@/shared/Chip'
import { Page } from '@/shared/Page'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { ReviewDate } from '../components/ReviewDate'
import { contactMessage, isPending, KIND_LABELS, URGENCY_LABELS, urgencyOf, type Urgency } from '../domain/followups'
import type { FollowUpAction } from '../schemas'
import { useFollowUpAction, useFollowUps } from '../service'
import type { FollowUpView } from '../types'
import classes from './PendingPage.module.css'

const ORDER: Urgency[] = ['interrupted', 'overdue', 'week', 'later']

/** HC-05. Lo que hay que retomar, sin buscar en el chat. */
export function PendingPage() {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const [scheduled, setScheduled] = useState(false)
  const [moving, setMoving] = useState<FollowUpView | null>(null)
  const { data, error, refetch } = useFollowUps()
  if (!can('follow_ups.coordinate')) return <NoAccessState />

  const groups = scheduled
    ? [{ label: 'Con turno agendado', items: (data ?? []).filter((f) => !isPending(f)) }]
    : ORDER.map((urgency) => ({
        label: URGENCY_LABELS[urgency],
        items: (data ?? []).filter((f) => isPending(f) && urgencyOf(f, today(tz)) === urgency),
      }))

  return (
    <Page title="Pendientes">
      {can('clinical_records.read') && <OpenEncounters />}
      <div className={classes.filter}>
        <ChipGroup label="Qué mostrar">
          <Chip selected={!scheduled} onClick={() => setScheduled(false)}>Por retomar</Chip>
          <Chip selected={scheduled} onClick={() => setScheduled(true)}>Con turno</Chip>
        </ChipGroup>
      </div>
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <LoadingState label="Cargando pendientes" />
      ) : groups.every((g) => !g.items.length) ? (
        <EmptyState title={scheduled ? 'Ninguno tiene turno todavía' : 'No hay nada por retomar'}>
          Acá aparece lo que se acuerda al cerrar cada consulta.
        </EmptyState>
      ) : (
        groups.map(
          ({ label, items }) =>
            items.length > 0 && (
              <section key={label} className={classes.group}>
                <h2>{label}</h2>
                <ul>
                  {items.map((f) => (
                    <Item key={f.id} followUp={f} onMove={() => setMoving(f)} />
                  ))}
                </ul>
              </section>
            ),
        )
      )}
      <Sheet opened={moving !== null} onClose={() => setMoving(null)} title="Cambiar la fecha">
        {moving && <MoveForm key={moving.id} followUp={moving} onDone={() => setMoving(null)} />}
      </Sheet>
    </Page>
  )
}

/** Consultas propias sin cerrar: también son trabajo pendiente. */
function OpenEncounters() {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const { data = [] } = useOpenEncounters()
  if (!data.length) return null
  return (
    <section className={classes.group}>
      <h2>Consultas sin cerrar</h2>
      <ul>
        {data.map((e) => (
          <li key={e.id} className={classes.item}>
            <div>
              <strong>{e.patientName}</strong>
              <p>{formatRelativeDate(localDateOf(e.occurredAt, tz), tz)}, {localTimeOf(e.occurredAt, tz)}{e.reason && `. ${e.reason}`}</p>
            </div>
            <Button variant="light" component={Link} to={`../pacientes/${e.patientId}/consulta/${e.id}`} aria-label={`Seguir con la consulta de ${e.patientName}`}>
              Seguir
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Item({ followUp: f, onMove }: { followUp: FollowUpView; onMove: () => void }) {
  const { organization, can } = useOrganization()
  const { openBooking } = useBooking()
  const act = useFollowUpAction()
  const tz = organization.timezone
  const name = patientName(f.patient)
  const pending = isPending(f)
  const run = (action: FollowUpAction, onSuccess: (saved: FollowUpView) => void) =>
    act.mutate({ id: f.id, patientId: f.patientId, action }, { onSuccess })
  const when = (start: string) => `${formatRelativeDate(localDateOf(start, tz), tz).toLowerCase()}, ${localTimeOf(start, tz)}`

  const resolve = () =>
    run({ action: 'resolve', version: f.version }, (saved) => {
      const id = `resuelto-${f.id}`
      notifications.show({
        id, color: 'success', title: 'Pendiente resuelto', autoClose: 10_000,
        message: (
          <span className={classes.undo}>
            {name}
            <Button
              variant="subtle"
              size="compact-md"
              onClick={() => {
                notifications.hide(id)
                act.mutate({ id: f.id, patientId: f.patientId, action: { action: 'reschedule', version: saved.version, reviewOn: f.reviewOn } }, {
                  onError: () => notifications.show({ color: 'danger', message: 'No se pudo deshacer' }),
                })
              }}
            >
              Deshacer
            </Button>
          </span>
        ),
      })
    })

  return (
    <li className={classes.item}>
      <div>
        <Anchor component={Link} to={`../pacientes/${f.patientId}`} className={classes.name}>
          {name}
        </Anchor>
        <p>
          {KIND_LABELS[f.kind]}{f.reason && f.reason !== KIND_LABELS[f.kind] && `: ${f.reason}`}
        </p>
        <p className={classes.muted}>
          {f.appointmentStart
            ? `Turno: ${when(f.appointmentStart)}`
            : f.interrupted
              ? `Era para el ${formatRelativeDate(f.reviewOn, tz).toLowerCase()}`
              : `Para el ${formatRelativeDate(f.reviewOn, tz).toLowerCase()}`}
          . Se ocupa {f.responsibleName}
        </p>
        {pending && f.candidate && (
          <Button variant="subtle" px={0} loading={act.isPending} onClick={() => run({ action: 'link', version: f.version, appointmentId: f.candidate!.id }, () =>
            notifications.show({ color: 'success', message: 'Quedó unido al turno que ya tenía' }))}>
            Ya tiene turno: {when(f.candidate.start)}. Usar ese
          </Button>
        )}
        {act.error && (
          <Alert color="danger" role="alert" mt="xs">
            {isApiError(act.error) ? act.error.message : 'No se pudo guardar. Probá de nuevo.'}
          </Alert>
        )}
      </div>
      {pending && (
        <div className={classes.actions}>
          {can('appointments.write') && (
            <Button variant="light" aria-label={`Agendar a ${name}`} onClick={() => openBooking({ patient: f.patient, followUpId: f.id })}>
              Agendar
            </Button>
          )}
          <Contact followUp={f} />
          <Menu position="bottom-end" shadow="md" width={220}>
            <Menu.Target>
              <ActionIcon aria-label={`Opciones de ${name}`}>
                <Ellipsis size={20} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item className={classes.menuItem} onClick={onMove}>Cambiar la fecha</Menu.Item>
              <Menu.Item className={classes.menuItem} onClick={resolve}>Marcar como resuelto</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </div>
      )}
    </li>
  )
}

/** Respeta cómo pidió que la contacten. Abrir el chat no demuestra que se haya escrito. */
function Contact({ followUp: f }: { followUp: FollowUpView }) {
  const { organization, can } = useOrganization()
  const { phone, firstName } = f.patient
  if (!can('contact.manage')) return null
  if (!phone) return <Text size="sm" c="dimmed">Sin teléfono</Text>
  if (f.contactPreference === 'none') return <Text size="sm" c="dimmed">Prefiere que no la contacten</Text>
  const digits = `591${normalizePhone(phone)}`
  if (f.contactPreference === 'call') {
    return (
      <Button variant="default" component="a" href={`tel:+${digits}`} aria-label={`Llamar a ${patientName(f.patient)}, ${formatPhone(phone)}`}>
        Llamar
      </Button>
    )
  }
  const text = contactMessage(firstName, organization.branding.displayName)
  return (
    <Button
      variant="default"
      component="a"
      href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`}
      target="_blank"
      rel="noreferrer"
      aria-label={`Escribir a ${patientName(f.patient)} por WhatsApp`}
    >
      WhatsApp
    </Button>
  )
}

function MoveForm({ followUp: f, onDone }: { followUp: FollowUpView; onDone: () => void }) {
  const act = useFollowUpAction()
  const [reviewOn, setReviewOn] = useState(f.reviewOn)
  return (
    <>
      <Text>{patientName(f.patient)}</Text>
      <ReviewDate value={reviewOn} onChange={setReviewOn} />
      {act.error && (
        <Alert color="danger" role="alert">
          {isApiError(act.error) ? act.error.message : 'No se pudo guardar. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button
          size="lg"
          disabled={!isLocalDate(reviewOn)}
          loading={act.isPending}
          onClick={() =>
            act.mutate({ id: f.id, patientId: f.patientId, action: { action: 'reschedule', version: f.version, reviewOn } }, { onSuccess: onDone })
          }
        >
          Guardar fecha
        </Button>
        <Button variant="subtle" onClick={onDone}>Volver</Button>
      </SheetFooter>
    </>
  )
}
