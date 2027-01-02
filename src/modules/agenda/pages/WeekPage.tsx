import { Button, Modal, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { blockingError } from '@/core/http/blockingError'
import { isApiError } from '@/core/http/client'
import { dayRange, formatRelativeDate, localDateOf, localTimeOf, type Instant } from '@/core/time'
import { Page } from '@/shared/Page'
import { ErrorState } from '@/shared/states'
import { AgendaLoading } from '../components/AgendaLoading'
import { AgendaTabs } from '../components/AgendaTabs'
import { AppointmentSheet } from '../components/AppointmentSheet'
import { RefreshButton } from '../components/RefreshButton'
import { SaveIssue } from '../components/SaveIssue'
import { IncompleteAvailability } from '../components/SlotPicker'
import { useDefaultProfessional } from '../components/useProfessional'
import { WeekCalendar } from '../components/WeekCalendar'
import { WeekList } from '../components/WeekList'
import { useWeek } from '../components/useWeek'
import { WeekNav } from '../components/WeekNav'
import { appointmentTitle } from '../domain/labels'
import { useAppointments, useCalendarEvents, useUpdateAppointment } from '../service'
import type { AppointmentView } from '../types'
import classes from './WeekPage.module.css'

interface Move {
  appointment: AppointmentView
  start: Instant
  end: Instant
  revert: () => void
}

/** Semana de la MacBook, como calendario o como lista. */
export default function WeekPage() {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const weekNav = useWeek()
  const range = dayRange(weekNav.week, tz, 7)
  const [params, setParams] = useSearchParams()
  const isList = params.get('vista') === 'lista'
  const appointments = useAppointments(range)
  const calendar = useCalendarEvents(range)
  const { professional, error: professionalError, refetch: refetchProfessional } = useDefaultProfessional()
  const update = useUpdateAppointment()
  /** Movimiento que no se pudo guardar y espera una decisión. */
  const [blocked, setBlocked] = useState<{ move: Move; error: unknown } | null>(null)

  // El turno abierto vive en la dirección: así funciona el enlace que queda en Google.
  const openId = params.get('turno')
  const selected = appointments.data?.find((a) => a.id === openId) ?? null
  const setOpen = (id: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (id) next.set('turno', id)
        else next.delete('turno')
        return next
      },
      { replace: true },
    )

  const undo = async (saved: AppointmentView, before: AppointmentView) => {
    try {
      const { start, end, confirmation } = before
      await update.mutateAsync({ id: saved.id, patch: { version: saved.version, start, end, confirmation, acceptWarnings: true } })
    } catch (e) {
      notifications.show({ color: 'danger', message: `No se pudo deshacer. ${isApiError(e) ? e.message : ''}` })
    }
  }

  const move = async (request: Move, acceptWarnings = false) => {
    const { appointment, start, end } = request
    try {
      const saved = await update.mutateAsync({ id: appointment.id, patch: { version: appointment.version, start, end, acceptWarnings } })
      setBlocked(null)
      const notice = `moved-${saved.id}`
      notifications.show({
        id: notice,
        color: 'success',
        autoClose: 10_000,
        title: `${appointmentTitle(saved)}: ${formatRelativeDate(localDateOf(saved.start, tz), tz)}, ${localTimeOf(saved.start, tz)} a ${localTimeOf(saved.end, tz)}`,
        message: (
          <Button
            variant="subtle"
            size="compact-md"
            onClick={() => {
              notifications.hide(notice)
              void undo(saved, appointment)
            }}
          >
            Deshacer
          </Button>
        ),
      })
    } catch (error) {
      setBlocked({ move: request, error })
    }
  }
  const giveUp = () => {
    blocked?.move.revert()
    setBlocked(null)
  }

  const error = blockingError(appointments) ?? blockingError({ data: professional, error: professionalError })
  return (
    <Page title={isList ? 'Lista de la semana' : 'Semana'} actions={<RefreshButton />}>
      <AgendaTabs />
      <WeekNav {...weekNav} />
      <IncompleteAvailability sources={calendar.data?.unavailableSources ?? []} />
      {!error && appointments.error && <Text c="danger">No pudimos actualizar los turnos. Puede haber cambios que no se ven.</Text>}
      {calendar.error && <Text c="danger">No pudimos mostrar los otros calendarios.</Text>}
      {error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void appointments.refetch()
            void refetchProfessional()
          }}
        />
      ) : !appointments.data || !professional ? (
        <AgendaLoading label="Cargando la semana" />
      ) : isList ? (
        <WeekList appointments={appointments.data} timezone={tz} onOpen={(a) => setOpen(a.id)} />
      ) : (
        <div className={classes.scroll}>
          <WeekCalendar
            week={weekNav.week}
            timezone={tz}
            workingHours={professional.workingHours}
            appointments={appointments.data}
            events={calendar.data?.events ?? []}
            canMove={can('appointments.write')}
            onOpen={(a) => setOpen(a.id)}
            onMove={(appointment, slot, revert) => void move({ appointment, ...slot, revert })}
          />
        </div>
      )}

      <AppointmentSheet appointment={selected} onClose={() => setOpen(null)} onMoved={weekNav.setWeek} />

      <Modal opened={blocked !== null} onClose={giveUp} title="El turno todavía no se movió" centered>
        {blocked && (
          <Stack gap="md">
            <SaveIssue
              error={blocked.error}
              isPending={update.isPending}
              acceptLabel="Mover igual"
              onAccept={() => void move(blocked.move, true)}
              onAlternative={(slot) => void move({ ...blocked.move, start: slot.start, end: slot.end })}
            />
            <Button variant="default" onClick={giveUp}>
              Dejarlo donde estaba
            </Button>
          </Stack>
        )}
      </Modal>
    </Page>
  )
}
