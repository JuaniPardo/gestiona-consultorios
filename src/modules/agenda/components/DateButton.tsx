import { Button, Popover } from '@mantine/core'
import { DatePicker } from '@mantine/dates'
import { CalendarSearch } from 'lucide-react'
import { useState } from 'react'
import type { LocalDate } from '@/core/time'

interface DateButtonProps {
  value: LocalDate
  onChange: (date: LocalDate) => void
  minDate?: LocalDate
  children: string
}

export function DateButton({ value, onChange, minDate, children }: DateButtonProps) {
  const [opened, setOpened] = useState(false)
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom" shadow="md" trapFocus>
      <Popover.Target>
        <Button variant="default" leftSection={<CalendarSearch size={18} aria-hidden />} onClick={() => setOpened((o) => !o)}>
          {children}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <DatePicker
          locale="es"
          firstDayOfWeek={1}
          size="md"
          value={value}
          defaultDate={value}
          minDate={minDate}
          onChange={(date) => {
            if (!date) return
            onChange(date)
            setOpened(false)
          }}
        />
      </Popover.Dropdown>
    </Popover>
  )
}
