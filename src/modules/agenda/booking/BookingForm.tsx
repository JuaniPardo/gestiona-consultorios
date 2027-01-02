import { Alert, Button, Checkbox, Collapse, NativeSelect, Text, TextInput, Textarea } from '@mantine/core'
import { ChevronDown, ChevronUp, Clock } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { currencySymbol, parseMoney } from '@/core/money'
import { addMinutes, formatDuration, formatRelativeDate, localDateOf, localTimeOf, toInstant } from '@/core/time'
import { useProfessionals, useServices } from '@/modules/catalog/service'
import { PatientForm } from '@/modules/patients/components/PatientForm'
import { PatientMatches, patientFromQuery } from '@/modules/patients/components/PatientMatches'
import { SelectedPatient } from '@/modules/patients/components/PatientSelector'
import { Chip } from '@/shared/Chip'
import { ErrorState } from '@/shared/states'
import { SheetFooter } from '@/shared/Sheet'
import { SaveIssue } from '../components/SaveIssue'
import { SlotPicker } from '../components/SlotPicker'
import { AgendaLoading } from '../components/AgendaLoading'
import { useDefaultProfessional } from '../components/useProfessional'
import { interpretText } from '../domain/interpret'
import { CONTACT_LABELS } from '../domain/labels'
import { useCreateAppointment } from '../service'
import type { AppointmentView, ContactPreference } from '../types'
import classes from './BookingForm.module.css'
import type { BookingDraft } from './draft'

interface BookingFormProps {
  draft: BookingDraft
  onChange: (draft: BookingDraft) => void
  onDone: (appointment: AppointmentView) => void
}

export function BookingForm({ draft, onChange, onDone }: BookingFormProps) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const { professional, error: professionalError, refetch } = useDefaultProfessional()
  const { data: professionals = [] } = useProfessionals()
  const { data: services = [] } = useServices()
  const create = useCreateAppointment()
  const [pickingSlot, setPickingSlot] = useState(draft.time === null)
  const [showMore, setShowMore] = useState(Boolean(draft.note || draft.contactPreference))
  const [missing, setMissing] = useState<{ text?: string; time?: string; amount?: string }>({})

  if (professionalError) return <ErrorState error={professionalError} onRetry={() => void refetch()} />
  if (!professional) return <AgendaLoading />
  const professionalId = draft.professionalId ?? professional.id

  const set = (patch: Partial<BookingDraft>) => {
    // Cambiar de paciente corta el vínculo con el pendiente de la anterior.
    onChange({ ...draft, ...('patient' in patch && { followUpId: undefined }), ...patch })
    setMissing({})
    if (create.error) create.reset()
  }

  if (draft.newPatient) {
    return (
      <PatientForm
        initial={draft.newPatient}
        onDraft={(newPatient) => set({ newPatient })}
        onCancel={() => set({ newPatient: null })}
        onDone={(patient) => set({ patient, newPatient: null })}
      />
    )
  }

  const { who, service: suggested } = interpretText(draft.text, services)
  const service = services.find((s) => s.id === draft.serviceId)
  const locked = draft.uncertain && !create.isPending

  const save = (acceptWarnings = false) => {
    const amountText = draft.deposited ? (draft.depositAmount ?? '').trim() : ''
    const problems = {
      amount: amountText && !parseMoney(amountText) ? 'Escribí solo el importe. Ej.: 150' : undefined,
      text: draft.text.trim() || draft.patient ? undefined : 'Escribí un nombre o elegí una paciente',
      time: draft.time ? undefined : 'Elegí un horario',
    }
    setMissing(problems)
    if (problems.time) setPickingSlot(true)
    if (problems.text || problems.amount || !draft.time) return
    const start = toInstant(draft.date, draft.time, tz)
    // Queda en duda desde que sale: si el iPhone cierra la app antes de la respuesta,
    // al volver solo se puede repetir lo mismo y no se pierde ni se duplica nada.
    onChange({ ...draft, uncertain: true })
    create.mutate(
      {
        idempotencyKey: draft.idempotencyKey,
        input: {
          start,
          end: addMinutes(start, draft.durationMin),
          professionalId,
          originalText: draft.text,
          patientId: draft.patient?.id,
          serviceId: draft.serviceId ?? undefined,
          followUpId: draft.followUpId,
          administrativeNote: draft.note,
          contactPreference: draft.contactPreference ?? undefined,
          deposit: draft.deposited ? 'received' : 'pending',
          depositAmountCents: parseMoney(amountText) ?? undefined,
          acceptWarnings,
        },
      },
      {
        onSuccess: onDone,
        // Solo un corte deja la duda de si se guardó; cualquier respuesta la resuelve.
        onError: (error) => onChange({ ...draft, uncertain: isApiError(error, 'network') }),
      },
    )
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save()
  }

  const when = draft.time && `${formatRelativeDate(draft.date, tz)}, ${draft.time}`

  return (
    <form onSubmit={submit} noValidate className={classes.form}>
      {locked && (
        <Alert color="warning" role="alert" title="No sabemos si se guardó">
          Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardado, no se va a duplicar.
        </Alert>
      )}
      <fieldset disabled={draft.uncertain} className={classes.fields}>
        {when && !pickingSlot && (
          <div className={classes.when}>
            <Clock size={20} aria-hidden />
            <span>
              <strong>{when}</strong>
              <small>{formatDuration(draft.durationMin)}</small>
            </span>
            <Button variant="subtle" onClick={() => setPickingSlot(true)}>
              Cambiar
            </Button>
          </div>
        )}

        {draft.patient ? (
          <SelectedPatient patient={draft.patient} onRemove={() => set({ patient: null })} />
        ) : null}
        <TextInput
          label={draft.patient ? 'Anotación' : '¿Qué anotamos?'}
          placeholder="Ej.: María Botox"
          description={draft.patient ? undefined : 'Como lo escribirías en tu calendario, o un teléfono'}
          value={draft.text}
          maxLength={200}
          autoComplete="off"
          enterKeyHint="done"
          error={missing.text}
          onChange={(e) => set({ text: e.currentTarget.value })}
        />

        {service ? (
          <Chip selected onClick={() => set({ serviceId: null })} label={`Quitar servicio ${service.name}`}>
            {service.name} ×
          </Chip>
        ) : (
          suggested && (
            <Chip onClick={() => set({ serviceId: suggested.id, durationMin: suggested.durationMin })}>
              Usar {suggested.name} · {formatDuration(suggested.durationMin)}
            </Chip>
          )
        )}

        {!draft.patient && who.length > 1 && (
          <div>
            <Text size="sm" fw={500} mb="sm">
              ¿Es alguna de ellas? Podés dejarlo para después
            </Text>
            <PatientMatches
              query={who}
              limit={3}
              onSelect={({ id, firstName, lastName, phone }) => set({ patient: { id, firstName, lastName, phone } })}
              onCreate={() => set({ newPatient: patientFromQuery(who) })}
            />
          </div>
        )}

        {pickingSlot && (
          <>
            <SlotPicker
              value={draft}
              professionalId={professionalId}
              onChange={({ date, time, durationMin }) => set({ date, time, durationMin })}
            />
            {missing.time && (
              <Text c="danger" size="sm" role="alert">
                {missing.time}
              </Text>
            )}
          </>
        )}

        <Checkbox
          size="md"
          label="Ya dejó la seña"
          checked={draft.deposited ?? false}
          onChange={(e) => set({ deposited: e.currentTarget.checked })}
        />
        {draft.deposited && (
          <TextInput
            label={`Monto de la seña (${currencySymbol(organization)})`}
            description="Opcional"
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            value={draft.depositAmount ?? ''}
            error={missing.amount}
            onChange={(e) => set({ depositAmount: e.currentTarget.value })}
          />
        )}

        <div>
          <Button
            variant="subtle"
            px={0}
            aria-expanded={showMore}
            rightSection={showMore ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
            onClick={() => setShowMore((v) => !v)}
          >
            Más datos
          </Button>
          <Collapse expanded={showMore}>
            <div className={classes.more}>
              <NativeSelect
                label="Servicio"
                value={draft.serviceId ?? ''}
                onChange={(e) => {
                  const next = services.find((s) => s.id === e.currentTarget.value)
                  set({ serviceId: next?.id ?? null, durationMin: next?.durationMin ?? draft.durationMin })
                }}
                data={[{ value: '', label: 'Sin elegir' }, ...services.map((s) => ({ value: s.id, label: s.name }))]}
              />
              {professionals.length > 1 && (
                <NativeSelect
                  label="Profesional"
                  value={professionalId}
                  onChange={(e) => set({ professionalId: e.currentTarget.value })}
                  data={professionals.map((p) => ({ value: p.id, label: p.name }))}
                />
              )}
              <Textarea
                label="Observación administrativa"
                description="La ve todo el equipo. No anotes datos clínicos."
                autosize
                minRows={2}
                maxLength={500}
                value={draft.note}
                onChange={(e) => set({ note: e.currentTarget.value })}
              />
              <NativeSelect
                label="Cómo contactarla"
                value={draft.contactPreference ?? ''}
                onChange={(e) => set({ contactPreference: (e.currentTarget.value || null) as ContactPreference | null })}
                data={[
                  { value: '', label: 'Sin preferencia' },
                  ...Object.entries(CONTACT_LABELS).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>
          </Collapse>
        </div>
      </fieldset>

      {!locked && (
        <SaveIssue
          error={create.error}
          isPending={create.isPending}
          acceptLabel="Agendar igual"
          onAccept={() => save(true)}
          onAlternative={(slot) => {
            set({ date: localDateOf(slot.start, tz), time: localTimeOf(slot.start, tz) })
            setPickingSlot(false)
          }}
        />
      )}

      <SheetFooter>
        <Button type="submit" size="lg" loading={create.isPending}>
          {locked ? 'Reintentar' : when ? `Agendar ${when.toLowerCase()}` : 'Agendar'}
        </Button>
      </SheetFooter>
    </form>
  )
}
