import { UnstyledButton } from '@mantine/core'
import { Plus } from 'lucide-react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { formatDuration, localTimeOf, minutesBetween, type Instant } from '@/core/time'
import { appointmentTitle, depositTag, missingLabel, statusOf } from '../domain/labels'
import type { TimelineItem } from '../domain/timeline'
import type { AppointmentView } from '../types'
import { DepositMark } from './DepositMark'
import classes from './DayTimeline.module.css'

interface DayTimelineProps {
  items: TimelineItem[]
  now: Instant
  onOpen: (appointment: AppointmentView) => void
  /** Ausente si la persona no puede reservar. */
  onBook?: (start: Instant) => void
}

export function DayTimeline({ items, now, onOpen, onBook }: DayTimelineProps) {
  const { organization } = useOrganization()
  const time = (instant: Instant) => localTimeOf(instant, organization.timezone)
  return (
    <ol className={classes.timeline}>
      {items.map((item) => {
        const past = item.end <= now
        const key = `${item.type}-${item.start}-${item.type === 'appointment' ? item.appointment.id : item.type === 'event' ? item.event.id : ''}`
        return (
          <li key={key} className={classes.row} data-past={past || undefined}>
            <time className={classes.time} dateTime={item.start}>
              {time(item.start)}
            </time>
            {item.type === 'appointment' && (
              <AppointmentCard appointment={item.appointment} current={item.start <= now && !past} onOpen={onOpen} />
            )}
            {item.type === 'event' && (
              <div className={classes.event}>
                {item.event.title}
                <small>
                  {item.event.sourceName}, hasta las {time(item.end)}
                </small>
              </div>
            )}
            {item.type === 'free' &&
              (onBook ? (
                <UnstyledButton className={classes.free} onClick={() => onBook(item.start)}>
                  <span>Libre {formatDuration(minutesBetween(item.start, item.end))}</span>
                  <span className={classes.book}>
                    <Plus size={18} aria-hidden /> Agendar
                  </span>
                </UnstyledButton>
              ) : (
                <div className={classes.free}>Libre {formatDuration(minutesBetween(item.start, item.end))}</div>
              ))}
          </li>
        )
      })}
    </ol>
  )
}

interface AppointmentCardProps {
  appointment: AppointmentView
  current?: boolean
  onOpen: (appointment: AppointmentView) => void
}

export function AppointmentCard({ appointment, current = false, onOpen }: AppointmentCardProps) {
  const { organization } = useOrganization()
  const status = statusOf(appointment)
  const deposit = depositTag(appointment, organization)
  const missing = appointment.attention === 'scheduled' ? missingLabel(appointment) : null
  return (
    <UnstyledButton className={classes.card} data-current={current || undefined} onClick={() => onOpen(appointment)}>
      <strong>{appointmentTitle(appointment)}</strong>
      <span className={classes.detail}>
        {[appointment.serviceName, formatDuration(minutesBetween(appointment.start, appointment.end))].filter(Boolean).join(' · ')}
      </span>
      {(current || missing || status || deposit) && (
        <span className={classes.tags}>
          {current && <em data-tone="brand">Ahora</em>}
          {missing && <em data-tone="warning">{missing}</em>}
          {status && <em data-tone={status.tone}>{status.text}</em>}
          {deposit && <em data-tone={deposit.tone}><DepositMark tone={deposit.tone} /> {deposit.text}</em>}
        </span>
      )}
    </UnstyledButton>
  )
}
