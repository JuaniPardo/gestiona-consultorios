import { Button, Group, SegmentedControl, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useEffect, useRef, useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { useDraft } from '@/core/drafts'
import { addDays, formatLongDate, localDateOf } from '@/core/time'
import { AgendaTabs } from '@/modules/agenda/components/AgendaTabs'
import { RefreshButton } from '@/modules/agenda/components/RefreshButton'
import { useWeek } from '@/modules/agenda/components/useWeek'
import { WeekNav } from '@/modules/agenda/components/WeekNav'
import { useUpdateAppointment } from '@/modules/agenda/service'
import { useServices } from '@/modules/catalog/service'
import { focusInView } from '@/shared/focusInView'
import { Page } from '@/shared/Page'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { AliasesSheet } from '../components/AliasesSheet'
import { AppointmentRow, type RowDraft } from '../components/AppointmentRow'
import { EventRow } from '../components/EventRow'
import { GoogleEventSheet } from '../components/GoogleEventSheet'
import table from '../components/table.module.css'
import { isPendingAppointment, isPendingEvent, pendingCount } from '../domain/pending'
import { useClassifyEvent, useCompleteAppointment, useReconciliationWeek, useUnlinkAppointment } from '../service'
import type { PatientOption, ReconciliationAppointment, ReconciliationEvent, ReconciliationWeek } from '../types'

type Filter = 'pending' | 'done' | 'all'
type Drafts = Record<string, RowDraft>
type Row =
  | { id: string; start: string; pending: boolean; appointment: ReconciliationAppointment }
  | { id: string; start: string; pending: boolean; event: ReconciliationEvent }

const toRows = (week: ReconciliationWeek): Row[] =>
  [
    ...week.appointments.map((a) => ({ id: a.id, start: a.start, pending: isPendingAppointment(a), appointment: a })),
    ...week.events.map((e) => ({ id: e.id, start: e.start, pending: isPendingEvent(e), event: e })),
  ].sort((a, b) => a.start.localeCompare(b.start))

export function ReconciliationPage() {
  const { can } = useOrganization()
  const weekNav = useWeek()
  const [aliasesOpen, setAliasesOpen] = useState(false)
  if (!can('appointments.reconcile')) return <NoAccessState />
  return (
    <Page
      title="Completar turnos"
      actions={
        <Group gap={4} wrap="nowrap">
          <Button variant="subtle" px="sm" onClick={() => setAliasesOpen(true)}>
            Abreviaturas
          </Button>
          <RefreshButton />
        </Group>
      }
    >
      <AgendaTabs />
      <WeekNav {...weekNav} />
      <WeekTable key={weekNav.week} week={weekNav.week} onNextWeek={() => weekNav.setWeek(addDays(weekNav.week, 7))} />
      <AliasesSheet opened={aliasesOpen} onClose={() => setAliasesOpen(false)} />
    </Page>
  )
}

function WeekTable({ week, onNextWeek }: { week: string; onNextWeek: () => void }) {
  const { organization, draftKey } = useOrganization()
  const { data, error, refetch } = useReconciliationWeek(week)
  const { data: services } = useServices()
  const complete = useCompleteAppointment()
  const unlink = useUnlinkAppointment()
  const classify = useClassifyEvent()
  const update = useUpdateAppointment()

  const [filter, setFilter] = useState<Filter>('pending')
  // Lo resuelto recién sigue en su lugar hasta cambiar de filtro o de semana: la tabla no salta.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, unknown>>({})
  const [googleFor, setGoogleFor] = useState<string | null>(null)
  const before = useRef(new Map<string, { patientId?: string; serviceId?: string }>())

  const [drafts, storeDrafts] = useDraft<Drafts>(draftKey('completar-turnos'), {})
  // Dos filas pueden guardarse a la vez: partir siempre de lo último.
  const latest = useRef(drafts)
  useEffect(() => {
    latest.current = drafts
  }, [drafts])
  const setDraft = (id: string, draft: RowDraft | null) => {
    const { [id]: _previous, ...rest } = latest.current
    latest.current = draft ? { ...rest, [id]: draft } : rest
    storeDrafts(latest.current)
  }

  const body = useRef<HTMLTableElement>(null)
  /** Pasa a la próxima fila pendiente, salvo que la persona ya esté en otra. */
  const advanceFrom = (id: string) => {
    const rows = [...(body.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const index = rows.findIndex((r) => r.dataset.row === id)
    const active = document.activeElement
    if (active && active !== document.body && !rows[index]?.contains(active)) return
    const next = rows.slice(index + 1).find((r) => r.dataset.pending)
    const inputs = [...(next?.querySelectorAll<HTMLElement>('[data-patient-input], [data-service-input]') ?? [])]
    const empty = inputs.find((i) => !(i as HTMLInputElement).value)
    focusInView(empty ?? next?.querySelector<HTMLElement>('[data-save]'))
  }

  // Al deshacer, el foco vuelve a la acción de esa fila, sin abrir la lista encima de las demás.
  const [focusRow, setFocusRow] = useState<string | null>(null)
  useEffect(() => {
    if (focusRow) focusInView(body.current?.querySelector<HTMLElement>(`[data-row="${focusRow}"] td:last-child button`))
  }, [focusRow])

  const setError = (id: string, value: unknown) => setErrors(({ [id]: _previous, ...rest }) => (value ? { ...rest, [id]: value } : rest))
  const run = async (id: string, operation: () => Promise<unknown>): Promise<boolean> => {
    setFocusRow(null)
    setSaving((current) => new Set(current).add(id))
    setError(id, null)
    setKept((current) => new Set(current).add(id))
    try {
      await operation()
      return true
    } catch (e) {
      setError(id, e)
      return false
    } finally {
      setSaving((current) => new Set([...current].filter((x) => x !== id)))
    }
  }

  const save = async (
    a: ReconciliationAppointment,
    choice: { patient: PatientOption; serviceId?: string; acceptSameDay?: boolean },
  ) => {
    const { patient, serviceId, acceptSameDay } = choice
    before.current.set(a.id, { patientId: a.patientId, serviceId: a.serviceId })
    const saved = await run(a.id, () =>
      complete.mutateAsync({ id: a.id, body: { version: a.version, patientId: patient.id, serviceId, acceptSameDay } }),
    )
    if (!saved) return
    setDraft(a.id, null)
    advanceFrom(a.id)
  }

  const undo = async (a: ReconciliationAppointment) => {
    const previous = before.current.get(a.id)
    const undone = await run(a.id, () =>
      previous?.patientId
        ? complete.mutateAsync({
            id: a.id,
            body: { version: a.version, patientId: previous.patientId, serviceId: previous.serviceId, acceptSameDay: true },
          })
        : unlink.mutateAsync({ id: a.id, version: a.version, serviceId: previous?.serviceId }),
    )
    if (!undone) return
    before.current.delete(a.id)
    setFocusRow(a.id)
  }

  const discard = async (a: ReconciliationAppointment) => {
    let version = a.version
    const cancelled = await run(a.id, async () => {
      version = (await update.mutateAsync({ id: a.id, patch: { version, attention: 'cancelled' } })).version
    })
    if (!cancelled) return
    setDraft(a.id, null)
    const notice = `cancelled-${a.id}`
    notifications.show({
      id: notice,
      autoClose: 10_000,
      message: (
        <Group justify="space-between">
          <span>Cancelaste «{a.originalText}». Queda el otro turno.</span>
          <Button
            variant="subtle"
            onClick={() => {
              notifications.hide(notice)
              void run(a.id, () =>
                update.mutateAsync({ id: a.id, patch: { version, attention: a.attention, acceptWarnings: true } }),
              ).then((ok) => {
                if (!ok) notifications.show({ color: 'danger', message: 'No se pudo deshacer. El turno sigue cancelado.' })
              })
            }}
          >
            Deshacer
          </Button>
        </Group>
      ),
    })
  }

  const classifyAs = async (eventId: string, rowId: string, as: 'block' | 'appointment' | null) => {
    if ((await run(rowId, () => classify.mutateAsync({ eventId, as }))) && as) advanceFrom(rowId)
  }

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data || !services) return <LoadingState />

  const rows = toRows(data)
  const pending = pendingCount(data)
  const visible = rows.filter((r) => filter === 'all' || kept.has(r.id) || r.pending === (filter === 'pending'))
  const days = new Map<string, Row[]>()
  for (const row of visible) {
    const date = localDateOf(row.start, organization.timezone)
    days.set(date, [...(days.get(date) ?? []), row])
  }
  const hasGoogle = organization.modules.includes('google_calendar')

  return (
    <>
      <Group justify="space-between" my="sm">
        <Text role="status">
          {pending === 0 ? 'Todo completo.' : pending === 1 ? 'Falta completar 1 reserva' : `Faltan completar ${pending} reservas`}
          {pending > 0 && ` de ${rows.length}.`}
        </Text>
        <SegmentedControl
          aria-label="Qué reservas mostrar"
          size="md"
          value={filter}
          onChange={(value) => {
            setFilter(value as Filter)
            setKept(new Set())
          }}
          data={[
            { value: 'pending', label: 'Pendientes' },
            { value: 'done', label: 'Completas' },
            { value: 'all', label: 'Todas' },
          ]}
        />
      </Group>

      {visible.length === 0 ? (
        <EmptyState
          title={filter === 'pending' ? 'No queda nada por completar' : 'No hay reservas para mostrar'}
          action={
            filter === 'pending' && (
              <Button variant="default" onClick={onNextWeek}>
                Ver la semana siguiente
              </Button>
            )
          }
        >
          {filter === 'pending' ? 'Esta semana está al día.' : 'Probá con otro filtro o con otra semana.'}
        </EmptyState>
      ) : (
        <table ref={body} className={table.table}>
          <thead className={table.head}>
            <tr>
              <th scope="col">Hora</th>
              <th scope="col">Reserva original</th>
              <th scope="col">Paciente</th>
              <th scope="col">Servicio</th>
              <th scope="col">Acción</th>
            </tr>
          </thead>
          {[...days].map(([date, items]) => (
            <tbody key={date}>
              <tr className={table.day}>
                <th scope="rowgroup" colSpan={5}>
                  {formatLongDate(date)}
                </th>
              </tr>
              {items.map((row) =>
                'event' in row ? (
                  <EventRow
                    key={row.id}
                    event={row.event}
                    isSaving={saving.has(row.id)}
                    error={errors[row.id]}
                    onClassify={(as) => void classifyAs(row.id, row.id, as)}
                  />
                ) : (
                  <AppointmentRow
                    key={row.id}
                    appointment={row.appointment}
                    services={services}
                    draft={drafts[row.id] ?? {}}
                    onDraft={(draft) => {
                      setDraft(row.id, draft)
                      setError(row.id, null)
                    }}
                    isSaving={saving.has(row.id)}
                    error={errors[row.id]}
                    onSave={(choice) => void save(row.appointment, choice)}
                    onUndo={() => void undo(row.appointment)}
                    onDiscard={() => void discard(row.appointment)}
                    onDismissError={() => setError(row.id, null)}
                    onShowGoogle={hasGoogle ? () => setGoogleFor(row.id) : undefined}
                    onUnclassify={() => void classifyAs(row.appointment.convertedFromEventId!, row.id, null)}
                  />
                ),
              )}
            </tbody>
          ))}
        </table>
      )}
      <GoogleEventSheet appointmentId={googleFor} onClose={() => setGoogleFor(null)} />
    </>
  )
}
