import { Alert, Button, Group, Text } from '@mantine/core'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { blockingError } from '@/core/http/blockingError'
import { readDraft, writeDraft } from '@/core/drafts'
import { dayRange, formatLongDate, isLocalDate, localDateOf, localTimeOf, minutesBetween, overlaps, startOfWeek, today, weekdayOf, type LocalDate } from '@/core/time'
import { ReconnectNotice } from '@/modules/calendar/ReconnectNotice'
import { Page } from '@/shared/Page'
import { EmptyState, ErrorState } from '@/shared/states'
import { useNow } from '@/shared/useNow'
import { useBooking } from '../booking/BookingProvider'
import { draftName } from '../booking/draft'
import { AgendaLoading } from '../components/AgendaLoading'
import { AgendaTabs } from '../components/AgendaTabs'
import { AppointmentSheet } from '../components/AppointmentSheet'
import { DateButton } from '../components/DateButton'
import { DayTimeline } from '../components/DayTimeline'
import { RefreshButton } from '../components/RefreshButton'
import { useDefaultProfessional } from '../components/useProfessional'
import { WeekStrip } from '../components/WeekStrip'
import { appointmentTitle } from '../domain/labels'
import { buildTimeline } from '../domain/timeline'
import { useAppointments, useCalendarEvents } from '../service'
import type { AppointmentView } from '../types'
import classes from './AgendaPage.module.css'

/** Al volver de otra app se recupera el día; más tarde, se empieza por hoy. */
const KEEP_DATE_MS = 30 * 60_000

export function AgendaPage() {
  const { organization, can, draftKey } = useOrganization()
  const tz = organization.timezone
  const now = useNow()
  const todayDate = localDateOf(now, tz)
  const [params, setParams] = useSearchParams()
  const dateKey = draftKey('agenda-date')
  const [fallback] = useState(() => readDraft<LocalDate>(dateKey, KEEP_DATE_MS) ?? today(tz))
  const param = params.get('fecha')
  const date = isLocalDate(param) ? param : fallback
  const setDate = (next: LocalDate) => setParams({ fecha: next }, { replace: true })
  useEffect(() => writeDraft(dateKey, date), [dateKey, date])

  const [selected, setSelected] = useState<AppointmentView | null>(null)
  // El enlace del evento de Google abre el turno.
  const linkedId = params.get('turno')
  const closeSheet = () => {
    setSelected(null)
    if (linkedId) setDate(date)
  }
  const booking = useBooking()
  const range = useMemo(() => dayRange(startOfWeek(date), tz, 7), [date, tz])
  const appointments = useAppointments(range)
  const calendar = useCalendarEvents(range)
  const { professional, error: professionalError, refetch: refetchProfessional } = useDefaultProfessional()

  const counts = useMemo(() => {
    const map = new Map<LocalDate, number>()
    for (const a of appointments.data ?? []) {
      const day = localDateOf(a.start, tz)
      map.set(day, (map.get(day) ?? 0) + 1)
    }
    return map
  }, [appointments.data, tz])

  const day = dayRange(date, tz)
  const inDay = <T extends { start: string; end: string }>(rows: T[] = []) =>
    rows.filter((r) => overlaps(r, { start: day.from, end: day.to }))
  const events = inDay(calendar.data?.events)
  const dayAppointments = inDay(appointments.data)
  const items = buildTimeline({
    date, timezone: tz, now, events, appointments: dayAppointments, workingHours: professional?.workingHours ?? [],
  })
  const next = date === todayDate ? dayAppointments.find((a) => a.start > now) : undefined
  const isOpenDay = professional?.workingHours.some((h) => h.weekday === weekdayOf(date))
  const error = blockingError(appointments) ?? blockingError({ data: professional, error: professionalError })

  return (
    <Page title={date === todayDate ? 'Hoy' : formatLongDate(date)} actions={<RefreshButton />}>
      <AgendaTabs />
      <div className={classes.column}>
        <Group gap="sm" mb="sm">
          {date !== todayDate && (
            <Button variant="default" onClick={() => setDate(todayDate)}>
              Hoy
            </Button>
          )}
          <DateButton value={date} onChange={setDate}>
            Fecha
          </DateButton>
          <Button variant="light" component={Link} to="disponibilidad">
            Disponibilidad
          </Button>
        </Group>
        <ReconnectNotice />
        <WeekStrip value={date} todayDate={todayDate} counts={counts} onChange={setDate} />

        {booking.pending && (
          <Alert color="info" title="Tenés una reserva sin terminar" mt="md">
            <Group justify="space-between">
              <Text size="sm">{draftName(booking.pending)}</Text>
              <Group gap="sm">
                <Button variant="subtle" onClick={booking.discard}>
                  Descartar
                </Button>
                <Button onClick={booking.resume}>Continuar</Button>
              </Group>
            </Group>
          </Alert>
        )}

        <div className={classes.notes}>
          {events
            .filter((e) => e.allDay)
            .map((e) => (
              <span key={e.id}>
                {e.sourceKind === 'holidays' ? 'Feriado: ' : ''}
                {e.title}
              </span>
            ))}
          {next && (
            <span>
              Próximo turno: <strong>{appointmentTitle(next)}</strong> a las {localTimeOf(next.start, tz)}
              {minutesBetween(now, next.start) < 60 && `, en ${minutesBetween(now, next.start)} min`}
            </span>
          )}
          {!error && appointments.error && <span>No pudimos actualizar los turnos. Puede haber cambios que no se ven.</span>}
          {calendar.error && <span>No pudimos mostrar tus otros calendarios.</span>}
          {Boolean(calendar.data?.unavailableSources.length) && (
            <span>No responde: {calendar.data?.unavailableSources.join(', ')}. Puede haber compromisos que no se ven.</span>
          )}
        </div>

        {error ? (
          <ErrorState
            error={error}
            onRetry={() => {
              void appointments.refetch()
              void refetchProfessional()
            }}
          />
        ) : !appointments.data || !professional ? (
          <AgendaLoading label="Cargando la agenda" />
        ) : items.length ? (
          <DayTimeline
            items={items}
            now={now}
            onOpen={setSelected}
            onBook={
              can('appointments.write') ? (start) => booking.openBooking({ date, time: localTimeOf(start, tz) }) : undefined
            }
          />
        ) : (
          <EmptyState title={isOpenDay ? 'Sin turnos' : 'No hay atención este día'}>
            {isOpenDay ? 'No hubo turnos ni quedan horarios por delante.' : 'Igual podés agendar si hace falta.'}
          </EmptyState>
        )}
      </div>
      <AppointmentSheet appointment={selected ?? appointments.data?.find((a) => a.id === linkedId) ?? null} onClose={closeSheet} onMoved={setDate} />
    </Page>
  )
}
