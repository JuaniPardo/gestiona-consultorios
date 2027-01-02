import { Button, Checkbox, Group, Input, Text, Textarea } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { ChevronLeft } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { useDraft } from '@/core/drafts'
import { formatDuration, formatLongDate, formatRelativeDate, localDateOf, localTimeOf, today, type LocalDate } from '@/core/time'
import { Chip, ChipGroup } from '@/shared/Chip'
import { Page } from '@/shared/Page'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { ErrorState } from '@/shared/states'
import { useBooking } from '../booking/BookingProvider'
import { DateButton } from '../components/DateButton'
import { DURATIONS, IncompleteAvailability, slotHint } from '../components/SlotPicker'
import { AgendaLoading } from '../components/AgendaLoading'
import { useDefaultProfessional } from '../components/useProfessional'
import { slotsToText } from '../domain/shareText'
import { useAvailability } from '../service'
import type { DayPart, Slot } from '../types'
import classes from './AvailabilityPage.module.css'

interface Filters {
  from: LocalDate
  days: number
  dayPart: DayPart
  durationMin: number
}

const PERIODS = [
  { days: 1, label: 'Ese día' },
  { days: 7, label: '7 días' },
  { days: 14, label: '14 días' },
]
const DAY_PARTS: { value: DayPart; label: string }[] = [
  { value: 'any', label: 'Todo el día' },
  { value: 'morning', label: 'Mañana' },
  { value: 'afternoon', label: 'Tarde' },
]

export function AvailabilityPage() {
  const { organization, can, draftKey } = useOrganization()
  const tz = organization.timezone
  const base = today(tz)
  const [stored, setFilters] = useDraft<Filters>(draftKey('availability'), { from: base, days: 7, dayPart: 'any', durationMin: 30 })
  const filters = stored.from < base ? { ...stored, from: base } : stored
  const [sharing, setSharing] = useState(false)
  const [chosen, setChosen] = useState<Slot[]>([])
  const [text, setText] = useState<string | null>(null)
  const { openBooking } = useBooking()
  const { professional, error: professionalError } = useDefaultProfessional()
  const { data, error: slotsError, refetch } = useAvailability(professional ? { ...filters, professionalId: professional.id } : null)
  const error = professionalError ?? slotsError

  const set = (patch: Partial<Filters>) => {
    setFilters({ ...filters, ...patch })
    setChosen([])
  }
  const toggle = (slot: Slot) =>
    setChosen((list) => (list.some((s) => s.start === slot.start) ? list.filter((s) => s.start !== slot.start) : [...list, slot]))

  const byDate = new Map<LocalDate, Slot[]>()
  for (const slot of data?.slots ?? []) {
    const date = localDateOf(slot.start, tz)
    byDate.set(date, [...(byDate.get(date) ?? []), slot])
  }

  return (
    <Page title="Disponibilidad">
      <Button component={Link} to=".." relative="path" variant="subtle" px={0} leftSection={<ChevronLeft size={18} aria-hidden />}>
        Agenda
      </Button>
      <div className={classes.filters}>
        <Input.Wrapper label="Desde" labelElement="div">
          <ChipGroup label="Desde">
            <DateButton value={filters.from} minDate={base} onChange={(from) => set({ from })}>
              {formatRelativeDate(filters.from, tz)}
            </DateButton>
            {PERIODS.map((p) => (
              <Chip key={p.days} selected={p.days === filters.days} onClick={() => set({ days: p.days })}>
                {p.label}
              </Chip>
            ))}
          </ChipGroup>
        </Input.Wrapper>
        <Input.Wrapper label="Franja" labelElement="div">
          <ChipGroup label="Franja">
            {DAY_PARTS.map((p) => (
              <Chip key={p.value} selected={p.value === filters.dayPart} onClick={() => set({ dayPart: p.value })}>
                {p.label}
              </Chip>
            ))}
          </ChipGroup>
        </Input.Wrapper>
        <Input.Wrapper label="Duración" labelElement="div">
          <ChipGroup label="Duración">
            {DURATIONS.map((d) => (
              <Chip key={d} selected={d === filters.durationMin} onClick={() => set({ durationMin: d })}>
                {formatDuration(d)}
              </Chip>
            ))}
          </ChipGroup>
        </Input.Wrapper>
        <Checkbox
          label="Elegir horarios para compartir"
          size="md"
          checked={sharing}
          onChange={(e) => {
            setSharing(e.currentTarget.checked)
            setChosen([])
          }}
        />
      </div>

      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <AgendaLoading label="Buscando horarios" />
      ) : (
        <div className={classes.results}>
          <IncompleteAvailability sources={data.unavailableSources} />
          {byDate.size === 0 && <Text>No hay horarios libres con estos filtros. Probá con más días u otra duración.</Text>}
          {[...byDate].map(([date, slots]) => (
            <section key={date}>
              <h2>{formatLongDate(date)}</h2>
              <ChipGroup label={formatLongDate(date)}>
                {slots.map((slot) => (
                  <Chip
                    key={slot.start}
                    detail={slotHint(slot)}
                    selected={chosen.some((s) => s.start === slot.start)}
                    onClick={() =>
                      sharing
                        ? toggle(slot)
                        : can('appointments.write') &&
                          openBooking({ date, time: localTimeOf(slot.start, tz), durationMin: filters.durationMin })
                    }
                  >
                    {localTimeOf(slot.start, tz)}
                  </Chip>
                ))}
              </ChipGroup>
            </section>
          ))}
        </div>
      )}

      {sharing && (
        <div className={classes.bar}>
          <Button size="lg" fullWidth disabled={!chosen.length} onClick={() => setText(slotsToText(chosen, tz))}>
            {chosen.length ? `Compartir ${chosen.length} ${chosen.length === 1 ? 'horario' : 'horarios'}` : 'Tocá los horarios a ofrecer'}
          </Button>
        </div>
      )}
      <Sheet opened={text !== null} onClose={() => setText(null)} title="Compartir horarios">
        <ShareText text={text ?? ''} onChange={setText} />
      </Sheet>
    </Page>
  )
}

function ShareText({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      notifications.show({ color: 'success', message: 'Texto copiado. Pegalo en el chat.' })
    } catch {
      notifications.show({ color: 'danger', message: 'No se pudo copiar. Mantené apretado el texto y elegí Copiar.' })
    }
  }
  return (
    <>
      <Textarea label="Mensaje" autosize minRows={5} value={text} onChange={(e) => onChange(e.currentTarget.value)} />
      <Text c="dimmed" size="sm">
        Ofrecer un horario todavía no lo reserva.
      </Text>
      <SheetFooter>
        <Group grow>
          {typeof navigator.share === 'function' && (
            // Cerrar el menú de compartir sin elegir nada no es un error.
            <Button size="lg" onClick={() => void navigator.share({ text }).catch(() => undefined)}>
              Enviar
            </Button>
          )}
          <Button size="lg" variant="default" onClick={() => void copy()}>
            Copiar
          </Button>
        </Group>
      </SheetFooter>
    </>
  )
}
