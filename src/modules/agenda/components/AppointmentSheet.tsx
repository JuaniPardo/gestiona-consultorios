import { Alert, Anchor, Button, Group, NativeSelect, Text, Textarea, TextInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useState } from 'react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { useDraft } from '@/core/drafts'
import { isApiError } from '@/core/http/client'
import { currencySymbol, formatMoney, parseMoney } from '@/core/money'
import { addMinutes, formatLongDate, formatRelativeDate, localDateOf, localTimeOf, minutesBetween, toInstant, today, type LocalDate } from '@/core/time'
import { formatPhone } from '@/core/text'
import { useServices } from '@/modules/catalog/service'
import { StartEncounterButton } from '@/modules/clinical/components/StartEncounterButton'
import { RetakeFollowUp } from '@/modules/followups/components/RetakeFollowUp'
import { useFollowUps } from '@/modules/followups/service'
import { PatientForm } from '@/modules/patients/components/PatientForm'
import { patientFromQuery } from '@/modules/patients/components/PatientMatches'
import { PatientSelector, type PatientRef } from '@/modules/patients/components/PatientSelector'
import type { PatientInput } from '@/modules/patients/schemas'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { interpretText } from '../domain/interpret'
import { appointmentTitle, CONFIRMATION_LABELS, CONTACT_LABELS, missingLabel, SYNC_LABELS } from '../domain/labels'
import type { AppointmentPatch } from '../schemas'
import { useUpdateAppointment } from '../service'
import type { AppointmentView } from '../types'
import classes from './AppointmentSheet.module.css'
import { GoogleReviewNotice } from './GoogleReviewNotice'
import { DepositMark } from './DepositMark'
import { SaveIssue } from './SaveIssue'
import { SlotPicker, type SlotValue } from './SlotPicker'

interface AppointmentSheetProps {
  /** Turno a mostrar; `null` cierra el panel. */
  appointment: AppointmentView | null
  onClose: () => void
  /** Para seguir al turno hasta su nuevo día. */
  onMoved?: (date: LocalDate) => void
}

/** Ver, mover, completar o cancelar un turno desde cualquier pantalla. */
export function AppointmentSheet({ appointment, onClose, onMoved }: AppointmentSheetProps) {
  // Conserva el contenido mientras el panel se cierra.
  const [shown, setShown] = useState(appointment)
  if (appointment && appointment !== shown) setShown(appointment)
  return (
    <Sheet opened={appointment !== null} onClose={onClose} title={shown ? appointmentTitle(shown) : ''}>
      {shown && <Content key={shown.id} initial={shown} onClose={onClose} onMoved={onMoved} />}
    </Sheet>
  )
}

/** Solo lo que se tocó: lo demás sigue al turno, aunque otra persona lo cambie mientras tanto. */
interface EditDraft {
  patient?: PatientRef | null
  /** Paciente que tenía el turno al elegir. Si después cambió, lo elegido ya no vale. */
  overPatientId?: string | null
  serviceId?: string
  note?: string
  /** Alta a medio escribir. */
  newPatient?: Partial<PatientInput>
}

type Mode = 'view' | 'move' | 'edit' | 'new-patient' | 'cancel' | 'retake' | 'deposit'

function Content({ initial, onClose, onMoved }: { initial: AppointmentView; onClose: () => void; onMoved?: (date: LocalDate) => void }) {
  const { organization, can, draftKey } = useOrganization()
  const tz = organization.timezone
  const { data: services = [] } = useServices()
  const update = useUpdateAppointment()
  const [current, setCurrent] = useState(initial)
  const [draft, setDraft] = useDraft<EditDraft | null>(draftKey(`turno-${initial.id}`), null)
  // Con una edición a medias se vuelve directo a ella.
  const [mode, setMode] = useState<Mode>(() =>
    !draft || initial.attention !== 'scheduled' || !can('appointments.write') ? 'view' : draft.newPatient ? 'new-patient' : 'edit',
  )
  const [slot, setSlot] = useState<SlotValue>(() => ({
    date: localDateOf(initial.start, tz), time: localTimeOf(initial.start, tz), durationMin: minutesBetween(initial.start, initial.end),
  }))
  const interpretation = interpretText(initial.originalText, services)
  const currentPatientId = current.patientId ?? null
  const chosePatient = draft?.patient !== undefined && draft.overPatientId === currentPatientId
  const patient = (chosePatient ? draft.patient : current.patient) ?? null
  const serviceId = draft?.serviceId ?? current.serviceId ?? ''
  const note = draft?.note ?? current.administrativeNote ?? ''
  const edit = (patch: EditDraft) => {
    if (update.error) update.reset()
    setDraft({ ...draft, ...patch })
  }
  const choosePatient = (next: PatientRef | null) =>
    edit({ patient: next, overPatientId: currentPatientId, newPatient: undefined })
  const saveEdit = (acceptWarnings = false) =>
    save(
      {
        ...(chosePatient && { patientId: patient?.id ?? null }),
        ...(draft?.serviceId !== undefined && { serviceId: serviceId || null }),
        ...(draft?.note !== undefined && { administrativeNote: note.trim() || null }),
        acceptWarnings,
      },
      () => {
        setDraft(null)
        setMode('view')
      },
    )

  const [amount, setAmount] = useState('')
  const [amountError, setAmountError] = useState<string>()
  const canWrite = can('appointments.write')
  const followUp = useFollowUps().data?.find((f) => f.appointmentId === current.id)
  const date = localDateOf(current.start, tz)
  const go = (next: Mode) => {
    update.reset()
    setMode(next)
  }

  const save = (patch: Omit<AppointmentPatch, 'version'>, onSaved: (saved: AppointmentView) => void) =>
    update.mutate(
      { id: current.id, patch: { ...patch, version: current.version } },
      {
        onSuccess: (saved) => {
          setCurrent(saved)
          onSaved(saved)
        },
        onError: (error) => {
          // Mostrar la versión vigente; la próxima vez se guarda sobre ella.
          if (isApiError(error, 'version_mismatch')) setCurrent((error.details as { current: AppointmentView }).current)
        },
      },
    )

  const notifyMoved = (saved: AppointmentView, before: AppointmentView) => {
    const id = `moved-${saved.id}`
    notifications.show({
      id,
      color: 'success',
      title: 'Turno movido',
      autoClose: 10_000,
      message: (
        <Group justify="space-between">
          <span>
            {formatRelativeDate(localDateOf(saved.start, tz), tz)} a las {localTimeOf(saved.start, tz)}
          </span>
          <Button
            variant="subtle"
            size="compact-md"
            onClick={async () => {
              notifications.hide(id)
              try {
                const { start, end, confirmation } = before
                await update.mutateAsync({ id: saved.id, patch: { version: saved.version, start, end, confirmation, acceptWarnings: true } })
                onMoved?.(localDateOf(start, tz))
              } catch (error) {
                notifications.show({ color: 'danger', message: isApiError(error) ? `No se pudo deshacer. ${error.message}` : 'No se pudo deshacer' })
              }
            }}
          >
            Deshacer
          </Button>
        </Group>
      ),
    })
  }

  const move = (acceptWarnings = false) => {
    if (!slot.time) return
    const before = current
    const start = toInstant(slot.date, slot.time, tz)
    save({ start, end: addMinutes(start, slot.durationMin), acceptWarnings }, (saved) => {
      onClose()
      onMoved?.(localDateOf(saved.start, tz))
      notifyMoved(saved, before)
    })
  }

  const issue = (acceptLabel: string, onAccept: () => void) => (
    <SaveIssue
      error={update.error}
      isPending={update.isPending}
      acceptLabel={acceptLabel}
      onAccept={onAccept}
      onAlternative={(s) => {
        update.reset()
        setSlot((v) => ({ ...v, date: localDateOf(s.start, tz), time: localTimeOf(s.start, tz) }))
      }}
    />
  )

  if (mode === 'new-patient') {
    return (
      <PatientForm
        initial={draft?.newPatient}
        onDraft={(newPatient) => edit({ newPatient })}
        onCancel={() => {
          edit({ newPatient: undefined })
          go('edit')
        }}
        onDone={({ id, firstName, lastName, phone }) => {
          choosePatient({ id, firstName, lastName, phone })
          go('edit')
        }}
      />
    )
  }

  const deposited = current.deposit === 'received'
  const openDeposit = () => {
    setAmount(current.depositAmountCents ? String(current.depositAmountCents / 100).replace('.', ',') : '')
    setAmountError(undefined)
    go('deposit')
  }
  if (mode === 'deposit') {
    const saveDeposit = () => {
      const cents = amount.trim() ? parseMoney(amount) : null
      if (amount.trim() && !cents) return setAmountError('Escribí solo el importe. Ej.: 150')
      save({ deposit: 'received', depositAmountCents: cents }, () => setMode('view'))
    }
    return (
      <form
        className={classes.depositForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          saveDeposit()
        }}
      >
        <TextInput
          label={`Monto de la seña (${currencySymbol(organization)})`}
          description="Podés dejarlo vacío y completarlo después."
          inputMode="decimal"
          autoComplete="off"
          maxLength={12}
          data-autofocus
          value={amount}
          error={amountError}
          onChange={(e) => {
            setAmount(e.currentTarget.value)
            setAmountError(undefined)
            if (update.error) update.reset()
          }}
        />
        {issue('Guardar igual', saveDeposit)}
        <SheetFooter>
          <Button type="submit" size="lg" loading={update.isPending}>
            {deposited ? 'Guardar' : 'Marcar señado'}
          </Button>
          <Group grow gap="sm">
            <Button variant="subtle" onClick={() => go('view')}>
              Volver
            </Button>
            {deposited && (
              <Button
                variant="subtle"
                color="danger"
                disabled={update.isPending}
                onClick={() => save({ deposit: 'pending' }, () => setMode('view'))}
              >
                Quitar la seña
              </Button>
            )}
          </Group>
        </SheetFooter>
      </form>
    )
  }

  if (mode === 'move') {
    return (
      <>
        <Text c="dimmed">
          Ahora está el {formatLongDate(date).toLowerCase()} a las {localTimeOf(current.start, tz)}.
        </Text>
        <SlotPicker
          value={slot}
          professionalId={current.professionalId}
          excludeAppointmentId={current.id}
          onChange={(next) => {
            update.reset()
            setSlot(next)
          }}
        />
        {issue('Mover igual', () => move(true))}
        <SheetFooter>
          <Button size="lg" disabled={!slot.time} loading={update.isPending} onClick={() => move()}>
            {slot.time ? `Mover a ${formatRelativeDate(slot.date, tz).toLowerCase()}, ${slot.time}` : 'Elegí un horario'}
          </Button>
          <Button variant="subtle" onClick={() => go('view')}>
            Volver
          </Button>
        </SheetFooter>
      </>
    )
  }

  if (mode === 'edit') {
    return (
      <>
        {current.originalText && <Text c="dimmed">Lo que se anotó: «{current.originalText}»</Text>}
        <PatientSelector
          key={patient?.id ?? 'none'}
          value={patient}
          onChange={(next) =>
            choosePatient(next && { id: next.id, firstName: next.firstName, lastName: next.lastName, phone: next.phone })
          }
          initialQuery={interpretation.who}
          onCreate={(q) => {
            edit({ newPatient: patientFromQuery(q) })
            go('new-patient')
          }}
        />
        <NativeSelect
          label="Servicio"
          description={!serviceId && interpretation.service ? `Por lo anotado, podría ser ${interpretation.service.name}` : undefined}
          value={serviceId}
          onChange={(e) => edit({ serviceId: e.currentTarget.value })}
          data={[{ value: '', label: 'Sin elegir' }, ...services.map((s) => ({ value: s.id, label: s.name }))]}
        />
        <Textarea
          label="Observación administrativa"
          description="La ve todo el equipo. No anotes datos clínicos."
          autosize
          minRows={2}
          maxLength={500}
          value={note}
          onChange={(e) => edit({ note: e.currentTarget.value })}
        />
        {issue('Guardar igual', () => saveEdit(true))}
        <SheetFooter>
          <Button
            size="lg"
            loading={update.isPending}
            onClick={() => saveEdit()}
          >
            Guardar
          </Button>
          <Button
            variant="subtle"
            onClick={() => {
              setDraft(null)
              go('view')
            }}
          >
            Volver
          </Button>
        </SheetFooter>
      </>
    )
  }

  if (mode === 'retake' && followUp) {
    return (
      <>
        <Text>Turno cancelado. El horario quedó libre.</Text>
        <RetakeFollowUp followUp={followUp} onDone={onClose} />
      </>
    )
  }

  const cancelled = current.attention === 'cancelled'
  const open = current.attention === 'scheduled'
  const missing = missingLabel(current)
  return (
    <>
      <GoogleReviewNotice appointment={current} onResolved={setCurrent} />
      <dl className={classes.facts}>
        <dt>Cuándo</dt>
        <dd>
          {formatLongDate(date)}, de {localTimeOf(current.start, tz)} a {localTimeOf(current.end, tz)}
        </dd>
        <dt>Servicio</dt>
        <dd>{current.serviceName ?? 'Sin elegir'}</dd>
        {current.patient?.phone && (
          <>
            <dt>Teléfono</dt>
            <dd>{formatPhone(current.patient.phone)}</dd>
          </>
        )}
        {current.contactPreference && (
          <>
            <dt>Contacto</dt>
            <dd>{CONTACT_LABELS[current.contactPreference]}</dd>
          </>
        )}
        <dt>Asistencia</dt>
        <dd>{cancelled ? 'Cancelado' : CONFIRMATION_LABELS[current.confirmation]}</dd>
        <dt>Seña</dt>
        <dd className={classes.deposit}>
          <span>
            <DepositMark tone={deposited ? 'success' : 'neutral'} /> {deposited ? 'Señado' : 'Sin seña'}
            {deposited && current.depositAmountCents && ` ${formatMoney(current.depositAmountCents, organization)}`}
            {deposited && current.depositRecordedAt && (
              <small>Anotado: {formatRelativeDate(localDateOf(current.depositRecordedAt, tz), tz).toLowerCase()}</small>
            )}
          </span>
          {canWrite && !cancelled && (
            <Button
              variant={deposited ? 'subtle' : 'default'}
              aria-label={deposited ? 'Cambiar la seña' : undefined}
              onClick={openDeposit}
            >
              {deposited ? 'Cambiar' : 'Anotar seña'}
            </Button>
          )}
        </dd>
        {current.administrativeNote && (
          <>
            <dt>Observación</dt>
            <dd>{current.administrativeNote}</dd>
          </>
        )}
        {current.originalText && (
          <>
            <dt>Lo anotado</dt>
            <dd>«{current.originalText}»</dd>
          </>
        )}
      </dl>

      {current.patientId && can('patients.read') && (
        <Anchor component={Link} to={`/o/${organization.slug}/pacientes/${current.patientId}`} className={classes.record}>
          {can('clinical_records.read') ? 'Abrir historia' : 'Ver ficha'}
        </Anchor>
      )}
      {current.patientId && can('clinical_records.write') && !cancelled && current.attention !== 'no_show' && date <= today(tz) && (
        <StartEncounterButton patientId={current.patientId} appointmentId={current.id} />
      )}
      {current.sync && (
        <Text size="sm" c="dimmed">
          {SYNC_LABELS[current.sync]}
        </Text>
      )}

      {mode === 'cancel' && (
        <Alert color="danger" title="¿Cancelar este turno?">
          <Text size="sm" mb="sm">
            El horario queda libre. El registro se conserva.
          </Text>
          <Group>
            <Button
              color="danger"
              loading={update.isPending}
              onClick={() =>
                save({ attention: 'cancelled' }, () => {
                  if (followUp) return setMode('retake')
                  onClose()
                  notifications.show({ message: 'Turno cancelado. El horario quedó libre.' })
                })
              }
            >
              Cancelar turno
            </Button>
            <Button variant="default" onClick={() => go('view')}>
              No, conservarlo
            </Button>
          </Group>
        </Alert>
      )}
      {issue('Seguir igual', () => undefined)}

      {canWrite && open && mode !== 'cancel' && (
        <SheetFooter>
          {missing && (
            <Button size="lg" onClick={() => go('edit')}>
              Completar datos
            </Button>
          )}
          <Group grow gap="sm">
            <Button size="lg" variant={missing ? 'default' : 'filled'} onClick={() => go('move')}>
              Mover
            </Button>
            {!missing && (
              <Button size="lg" variant="default" onClick={() => go('edit')}>
                Editar
              </Button>
            )}
          </Group>
          <Group grow gap="sm">
            {current.confirmation !== 'confirmed' && (
              <Button variant="subtle" px={0} loading={update.isPending} onClick={() => save({ confirmation: 'confirmed' }, () => undefined)}>
                Marcar confirmado
              </Button>
            )}
            <Button variant="subtle" color="danger" onClick={() => go('cancel')}>
              Cancelar turno
            </Button>
          </Group>
        </SheetFooter>
      )}
    </>
  )
}

