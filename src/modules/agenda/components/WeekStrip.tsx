import { ActionIcon, UnstyledButton } from '@mantine/core'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, daysFrom, formatLongDate, startOfWeek, type LocalDate } from '@/core/time'
import classes from './WeekStrip.module.css'

const LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

interface WeekStripProps {
  value: LocalDate
  todayDate: LocalDate
  /** Turnos por día, para ver la carga de un vistazo. */
  counts: Map<LocalDate, number>
  onChange: (date: LocalDate) => void
}

export function WeekStrip({ value, todayDate, counts, onChange }: WeekStripProps) {
  return (
    <div className={classes.strip}>
      <ActionIcon aria-label="Semana anterior" onClick={() => onChange(addDays(value, -7))}>
        <ChevronLeft size={22} />
      </ActionIcon>
      <div className={classes.days}>
        {daysFrom(startOfWeek(value), 7).map((date, i) => {
          const count = counts.get(date) ?? 0
          return (
            <UnstyledButton
              key={date}
              className={classes.day}
              aria-pressed={date === value}
              data-today={date === todayDate || undefined}
              aria-label={`${formatLongDate(date)}, ${count} ${count === 1 ? 'turno' : 'turnos'}`}
              onClick={() => onChange(date)}
            >
              <small>{LETTERS[i]}</small>
              <strong>{Number(date.slice(8))}</strong>
              <small>{count || '·'}</small>
            </UnstyledButton>
          )
        })}
      </div>
      <ActionIcon aria-label="Semana siguiente" onClick={() => onChange(addDays(value, 7))}>
        <ChevronRight size={22} />
      </ActionIcon>
    </div>
  )
}
