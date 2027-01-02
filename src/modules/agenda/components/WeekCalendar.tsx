import type { EventInput } from '@fullcalendar/core'
import esLocale from '@fullcalendar/core/locales/es'
import interactionPlugin from '@fullcalendar/interaction'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import { useEffect, useRef } from 'react'
import type { WorkingHours } from '@/core/organization/types'
import { localDateOf, minutesBetween, weekdayOf, type Instant, type LocalDate } from '@/core/time'
import { fromWallTime, toWallTime } from '../domain/calendarTime'
import { appointmentTitle, depositTag, missingLabel, statusOf } from '../domain/labels'
import type { AppointmentView, CalendarEventView } from '../types'
import classes from './WeekCalendar.module.css'

interface WeekCalendarProps {
  week: LocalDate
  timezone: string
  workingHours: WorkingHours[]
  appointments: AppointmentView[]
  events: CalendarEventView[]
  canMove: boolean
  onOpen: (appointment: AppointmentView) => void
  /** `revert` devuelve el turno a su lugar si no se guarda. */
  onMove: (appointment: AppointmentView, slot: { start: Instant; end: Instant }, revert: () => void) => void
}

/** En media hora entra una sola línea; la hora ya la dice la posición. */
const isShort = (start: string, end: string) => minutesBetween(start, end) <= 30

/** En la grilla no entra el texto: un signo lleno o vacío, explicado arriba. */
function DepositMark({ text, tone, decorative }: { text: string; tone: string; decorative?: boolean }) {
  return (
    <span className={classes.deposit} data-tone={tone} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': text, title: text })}>
      $
    </span>
  )
}

export function WeekCalendar(props: WeekCalendarProps) {
  const { week, timezone, workingHours, appointments, events, canMove, onOpen, onMove } = props
  const calendar = useRef<FullCalendar>(null)
  useEffect(() => {
    const api = calendar.current?.getApi()
    // Fuera del ciclo de React: el calendario actualiza su contenido al instante.
    queueMicrotask(() => api?.gotoDate(week))
  }, [week])

  const items: EventInput[] = [
    ...appointments.map((appointment): EventInput => {
      const missing = missingLabel(appointment)
      return {
        id: appointment.id,
        title: appointmentTitle(appointment),
        start: toWallTime(appointment.start, timezone),
        end: toWallTime(appointment.end, timezone),
        editable: canMove && appointment.attention === 'scheduled',
        interactive: true,
        classNames: [classes.appointment!, ...(missing ? [classes.incomplete!] : [])],
        extendedProps: { appointment, deposit: depositTag(appointment), detail: missing ?? statusOf(appointment)?.text ?? appointment.serviceName },
      }
    }),
    ...events.map((event): EventInput => ({
      id: event.id,
      title: event.title,
      start: toWallTime(event.start, timezone),
      end: toWallTime(event.end, timezone),
      allDay: event.allDay,
      editable: false,
      classNames: [classes.event!],
      extendedProps: { detail: event.effect === 'warn' ? event.sourceName : undefined },
    })),
  ]
  // Un turno fuera de la jornada tiene que verse igual: la grilla se estira hasta incluirlo.
  const timed = items.filter((i) => !i.allDay).map((i) => ({ start: String(i.start), end: String(i.end) }))
  const hour = (wall: string) => Number(wall.slice(11, 13)) + (wall.slice(14, 16) === '00' ? 0 : 1)
  const firstHour = Math.min(8, ...timed.map((i) => Number(i.start.slice(11, 13))))
  const lastHour = Math.max(20, ...timed.map((i) => (i.end.slice(0, 10) > i.start.slice(0, 10) ? 24 : hour(i.end))))
  const usesSunday =
    workingHours.some((h) => h.weekday === 0) || appointments.some((a) => weekdayOf(localDateOf(a.start, timezone)) === 0)

  return (
    <>
      <p className={classes.legend}>
        <DepositMark text="Señado" tone="success" decorative /> Señado
        <DepositMark text="Sin seña" tone="neutral" decorative /> Sin seña
      </p>
      <div className={classes.calendar}>
        <FullCalendar
          ref={calendar}
          plugins={[timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          initialDate={week}
          locale={esLocale}
          timeZone="UTC"
          now={() => toWallTime(new Date().toISOString(), timezone)}
          headerToolbar={false}
          firstDay={1}
          hiddenDays={usesSunday ? [] : [0]}
          height="auto"
          slotMinTime={{ hours: firstHour }}
          slotMaxTime={{ hours: lastHour }}
          slotDuration="00:30:00"
          snapDuration="00:15:00"
          slotLabelFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          dayHeaderFormat={{ weekday: 'short', day: 'numeric' }}
          allDayText="Día"
          nowIndicator
          slotEventOverlap={false}
          businessHours={workingHours.map((h) => ({ daysOfWeek: [h.weekday], startTime: h.from, endTime: h.to }))}
          events={items}
          eventContent={({ event, timeText }) => (
            <div className={classes.content} data-short={isShort(event.startStr, event.endStr) || undefined}>
              {event.extendedProps.deposit && <DepositMark {...event.extendedProps.deposit} />}
              <strong>{event.title}</strong>
              {!event.allDay && !isShort(event.startStr, event.endStr) && <span>{timeText}</span>}
              {event.extendedProps.detail && <span>{event.extendedProps.detail}</span>}
            </div>
          )}
          // La franja «Día» es para eventos de todo el día: un turno siempre tiene hora.
          eventAllow={(span) => !span.allDay}
          eventClick={({ event }) => event.extendedProps.appointment && onOpen(event.extendedProps.appointment)}
          eventChange={({ event, revert }) =>
            onMove(
              event.extendedProps.appointment,
              { start: fromWallTime(event.startStr, timezone), end: fromWallTime(event.endStr, timezone) },
              revert,
            )
          }
        />
      </div>
    </>
  )
}
