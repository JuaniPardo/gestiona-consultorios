import { ActionIcon, Button } from '@mantine/core'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, formatWeek } from '@/core/time'
import type { useWeek } from './useWeek'
import classes from './WeekNav.module.css'

export function WeekNav({ week, setWeek, isCurrent, goToCurrent }: ReturnType<typeof useWeek>) {
  return (
    <div className={classes.nav}>
      <ActionIcon aria-label="Semana anterior" onClick={() => setWeek(addDays(week, -7))}>
        <ChevronLeft size={22} />
      </ActionIcon>
      <ActionIcon aria-label="Semana siguiente" onClick={() => setWeek(addDays(week, 7))}>
        <ChevronRight size={22} />
      </ActionIcon>
      <h2 className={classes.label} aria-live="polite">
        {formatWeek(week)}
      </h2>
      {!isCurrent && (
        <Button variant="subtle" px="sm" style={{ flex: 'none' }} onClick={goToCurrent}>
          Esta semana
        </Button>
      )}
    </div>
  )
}
