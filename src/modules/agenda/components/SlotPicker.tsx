import { Alert, Input, Loader, Text, TextInput } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { addDays, formatDuration, formatRelativeDate, localTimeOf, today, type LocalDate, type LocalTime } from '@/core/time'
import { Chip, ChipGroup } from '@/shared/Chip'
import { useAvailability } from '../service'
import type { Slot } from '../types'
import { DateButton } from './DateButton'
import classes from './SlotPicker.module.css'

export const DURATIONS = [30, 45, 60, 90, 120]

export interface SlotValue {
  date: LocalDate
  time: LocalTime | null
  durationMin: number
}

interface SlotPickerProps {
  value: SlotValue
  onChange: (value: SlotValue) => void
  professionalId: string
  excludeAppointmentId?: string
}

/** Lo que conviene saber de un horario, sin detalles largos. */
export const slotHint = (slot: Slot): string | undefined =>
  slot.warnings.some((w) => w.kind === 'event') ? 'compromiso' : undefined

export function IncompleteAvailability({ sources }: { sources: string[] }) {
  if (!sources.length) return null
  return (
    <Alert color="warning" title="Disponibilidad incompleta">
      No pudimos consultar: {sources.join(', ')}. Puede haber compromisos que no se ven acá.
    </Alert>
  )
}

export function SlotPicker({ value, onChange, professionalId, excludeAppointmentId }: SlotPickerProps) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const base = today(tz)
  const { data, error, isFetching, isPlaceholderData } = useAvailability({
    from: value.date, days: 1, durationMin: value.durationMin, professionalId, excludeAppointmentId,
  })
  const quickDates = Array.from({ length: 7 }, (_, i) => addDays(base, i))
  const durations = DURATIONS.includes(value.durationMin)
    ? DURATIONS
    : [...DURATIONS, value.durationMin].sort((a, b) => a - b)

  return (
    <div className={classes.picker}>
      <Input.Wrapper label="Día" labelElement="div">
        <div className={classes.dates}>
          {quickDates.map((date) => (
            <Chip key={date} selected={date === value.date} onClick={() => onChange({ ...value, date, time: null })}>
              {formatRelativeDate(date, tz)}
            </Chip>
          ))}
        </div>
        <DateButton value={value.date} minDate={base} onChange={(date) => onChange({ ...value, date, time: null })}>
          {quickDates.includes(value.date) ? 'Otro día' : formatRelativeDate(value.date, tz)}
        </DateButton>
      </Input.Wrapper>

      <Input.Wrapper label="Duración" labelElement="div">
        <ChipGroup label="Duración">
          {durations.map((durationMin) => (
            <Chip key={durationMin} selected={durationMin === value.durationMin} onClick={() => onChange({ ...value, durationMin })}>
              {formatDuration(durationMin)}
            </Chip>
          ))}
        </ChipGroup>
      </Input.Wrapper>

      <IncompleteAvailability sources={data?.unavailableSources ?? []} />

      <Input.Wrapper label={<>Horarios libres {isFetching && <Loader size={12} />}</>} labelElement="div">
        {error && <Text c="danger">No pudimos consultar los horarios. Podés escribir la hora.</Text>}
        {data?.slots.length === 0 && <Text c="dimmed">No quedan horarios libres ese día con esa duración.</Text>}
        <ChipGroup label="Horarios libres">
          {data?.slots.map((slot) => {
            const time = localTimeOf(slot.start, tz)
            return (
              // Mientras llegan los del día elegido se ven los anteriores, para no mover la pantalla, pero no se pueden tocar.
              <Chip
                key={slot.start} selected={time === value.time} detail={slotHint(slot)} disabled={isPlaceholderData}
                onClick={() => onChange({ ...value, time })}
              >
                {time}
              </Chip>
            )
          })}
        </ChipGroup>
        <TextInput
          className={classes.custom}
          type="time"
          label="Otra hora"
          value={value.time ?? ''}
          onChange={(e) => onChange({ ...value, time: e.currentTarget.value || null })}
        />
      </Input.Wrapper>
    </div>
  )
}
