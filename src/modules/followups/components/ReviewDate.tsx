import { TextInput } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { addDays, addMonths, formatLongDate, isLocalDate, today, type LocalDate } from '@/core/time'
import { Chip, ChipGroup } from '@/shared/Chip'

interface ReviewDateProps {
  value: LocalDate
  onChange: (date: LocalDate) => void
  error?: string
}

/** Fecha para volver a mirar el tema. No reserva nada. */
export function ReviewDate({ value, onChange, error }: ReviewDateProps) {
  const { organization } = useOrganization()
  const base = today(organization.timezone)
  const presets: [string, LocalDate][] = [
    ['1 semana', addDays(base, 7)],
    ['2 semanas', addDays(base, 14)],
    ['1 mes', addMonths(base, 1)],
    ['3 meses', addMonths(base, 3)],
    ['4 meses', addMonths(base, 4)],
    ['6 meses', addMonths(base, 6)],
  ]
  return (
    <div>
      <ChipGroup label="Plazo">
        {presets.map(([label, date]) => (
          <Chip key={label} selected={value === date} onClick={() => onChange(date)}>
            {label}
          </Chip>
        ))}
      </ChipGroup>
      <TextInput
        mt="sm"
        type="date"
        label="Revisar el"
        description={isLocalDate(value) ? formatLongDate(value) : undefined}
        min={base}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        error={error}
      />
    </div>
  )
}
