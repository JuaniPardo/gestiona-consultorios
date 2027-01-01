import { notifications } from '@mantine/notifications'
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { readDraft, writeDraft } from '@/core/drafts'
import { formatRelativeDate, isLocalDate, localDateOf, localTimeOf, today } from '@/core/time'
import { Sheet } from '@/shared/Sheet'
import { appointmentTitle } from '../domain/labels'
import type { AppointmentView } from '../types'
import { BookingForm } from './BookingForm'
import { createDraft, hasContent, type BookingDraft, type BookingPrefill } from './draft'

interface BookingContextValue {
  /** Abre la reserva rápida. Un horario nuevo se aplica al borrador pendiente. */
  openBooking: (prefill?: BookingPrefill) => void
  /** Reserva sin terminar, para ofrecer retomarla. */
  pending: BookingDraft | null
  resume: () => void
  discard: () => void
}

const BookingContext = createContext<BookingContextValue | null>(null)

/** Dentro de este lapso se vuelve directo al formulario, sin tocar nada. */
const AUTO_RESUME_MS = 60 * 60_000

interface StoredBooking {
  draft: BookingDraft
  opened: boolean
}

export function BookingProvider({ children }: { children: ReactNode }) {
  const { organization, draftKey } = useOrganization()
  const key = draftKey('booking')
  const navigate = useNavigate()
  const location = useLocation()
  const tz = organization.timezone

  const [state, setState] = useState<{ draft: BookingDraft | null; opened: boolean }>(() => {
    const stored = readDraft<StoredBooking>(key)
    return { draft: stored?.draft ?? null, opened: readDraft<StoredBooking>(key, AUTO_RESUME_MS)?.opened ?? false }
  })

  const store = useCallback(
    (draft: BookingDraft | null, opened: boolean) => {
      setState({ draft, opened })
      writeDraft(key, draft && ({ draft, opened } satisfies StoredBooking))
    },
    [key],
  )

  const openBooking = useCallback(
    (prefill: BookingPrefill = {}) => {
      // Sin fecha indicada, usar el día que se está mirando.
      const viewed = new URLSearchParams(location.search).get('fecha')
      const base = today(tz)
      const date = isLocalDate(viewed) && viewed >= base ? viewed : base
      const current = state.draft
      const next = current && hasContent(current) ? { ...current, ...(current.uncertain ? {} : prefill) } : createDraft(date, prefill)
      store(next, true)
    },
    [location.search, state.draft, store, tz],
  )

  const close = () => store(state.draft && hasContent(state.draft) ? state.draft : null, false)

  const done = (appointment: AppointmentView) => {
    store(null, false)
    const date = localDateOf(appointment.start, tz)
    notifications.show({
      color: 'success',
      title: 'Turno guardado',
      message: `${appointmentTitle(appointment)}, ${formatRelativeDate(date, tz).toLowerCase()} a las ${localTimeOf(appointment.start, tz)}`,
    })
    void navigate(`/o/${organization.slug}/agenda?fecha=${date}`)
  }

  const value = useMemo<BookingContextValue>(
    () => ({
      openBooking,
      pending: !state.opened && state.draft && hasContent(state.draft) ? state.draft : null,
      resume: () => store(state.draft, true),
      discard: () => store(null, false),
    }),
    [openBooking, state, store],
  )

  return (
    <BookingContext value={value}>
      {children}
      <Sheet opened={state.opened && state.draft !== null} onClose={close} title={state.draft?.newPatient ? 'Nueva paciente' : 'Agendar'}>
        {state.draft && <BookingForm draft={state.draft} onChange={(draft) => store(draft, true)} onDone={done} />}
      </Sheet>
    </BookingContext>
  )
}

// oxlint-disable-next-line react/only-export-components
export function useBooking(): BookingContextValue {
  const value = use(BookingContext)
  if (!value) throw new Error('useBooking se usa dentro de BookingProvider')
  return value
}
