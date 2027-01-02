import { UnstyledButton } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { formatLongDate, localDateOf, localTimeOf } from '@/core/time'
import { EmptyState } from '@/shared/states'
import { appointmentTitle, depositTag, missingLabel, statusOf } from '../domain/labels'
import type { AppointmentView } from '../types'
import { DepositMark } from './DepositMark'
import classes from './WeekList.module.css'

interface WeekListProps {
  appointments: AppointmentView[]
  timezone: string
  onOpen: (appointment: AppointmentView) => void
}

/** La semana como lista, para recorrerla de corrido o con lector de pantalla. */
export function WeekList({ appointments, timezone, onOpen }: WeekListProps) {
  const { organization } = useOrganization()
  if (!appointments.length) return <EmptyState title="No hay turnos esta semana" />
  const days = new Map<string, AppointmentView[]>()
  for (const a of appointments) {
    const date = localDateOf(a.start, timezone)
    days.set(date, [...(days.get(date) ?? []), a])
  }
  return [...days].map(([date, items]) => (
    <section key={date} className={classes.day}>
      <h3>{formatLongDate(date)}</h3>
      <ul>
        {items.map((a) => {
          const missing = missingLabel(a)
          const status = statusOf(a)
          const deposit = depositTag(a, organization)
          return (
            <li key={a.id}>
              <UnstyledButton className={classes.row} onClick={() => onOpen(a)}>
                <span className={classes.time}>
                  {localTimeOf(a.start, timezone)} a {localTimeOf(a.end, timezone)}
                </span>
                <strong>{appointmentTitle(a)}</strong>
                <span>{a.serviceName}</span>
                <span data-tone={missing ? 'warning' : status?.tone}>{missing ?? status?.text}</span>
                <span data-tone={deposit?.tone}>{deposit && <><DepositMark tone={deposit.tone} /> {deposit.text}</>}</span>
              </UnstyledButton>
            </li>
          )
        })}
      </ul>
    </section>
  ))
}
