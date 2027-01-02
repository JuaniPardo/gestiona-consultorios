import { Alert, Button, Checkbox, NativeSelect, Radio, Stack, Text, Textarea, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { addDays, addMinutes, dayRange, formatRelativeDate, localDateOf, localTimeOf, toInstant, today } from '@/core/time'
import { SaveIssue } from '@/modules/agenda/components/SaveIssue'
import { SlotPicker, type SlotValue } from '@/modules/agenda/components/SlotPicker'
import { useAppointments } from '@/modules/agenda/service'
import type { Slot } from '@/modules/agenda/types'
import { useServices } from '@/modules/catalog/service'
import { ReviewDate } from '@/modules/followups/components/ReviewDate'
import { isPending as isOpen, KIND_LABELS } from '@/modules/followups/domain/followups'
import { useAssignees } from '@/modules/followups/service'
import type { FollowUpKind, FollowUpView } from '@/modules/followups/types'
import { Chip, ChipGroup } from '@/shared/Chip'
import { Fields } from '@/shared/Fields'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { useNow } from '@/shared/useNow'
import { closeEncounterSchema, type CloseEncounterInput } from '../schemas'
import type { EncounterDraft, PlanStep } from '../types'

const KINDS = ['control', 'session', 'reassessment'] as const satisfies FollowUpKind[]

interface ClosingDraft {
  /** Sin elección previa: cómo sigue es una decisión, no un valor por defecto. */
  decision: 'scheduled' | 'follow_up' | 'on_demand' | null
  slot: SlotValue
  serviceId: string
  /** Turno que la paciente ya tenía. */
  appointmentId: string | null
  kind: (typeof KINDS)[number]
  reason: string
  reviewOn: string
  responsibleUserId: string
  note: string
  stepIds: string[]
  followUpIds: string[]
}

interface CloseSheetProps {
  opened: boolean
  onClose: () => void
  encounter: EncounterDraft
  /** Hay un procedimiento registrado: recién ahí un paso puede darse por hecho. */
  hasProcedures: boolean
  pendingSteps: PlanStep[]
  followUps: FollowUpView[]
  error: unknown
  isPending: boolean
  onSubmit: (input: Omit<CloseEncounterInput, 'version'>) => void
  onEdit: () => void
}

/** HC-04. Cerrar siempre deja dicho cómo sigue. */
export function CloseSheet({
  opened, onClose, encounter, hasProcedures, pendingSteps, followUps, error, isPending, onSubmit, onEdit,
}: CloseSheetProps) {
  const { organization, session } = useOrganization()
  const tz = organization.timezone
  const { data: services = [] } = useServices()
  const { data: assignees = [] } = useAssignees()
  // Vive mientras la consulta está en pantalla: cerrar el panel sin querer no borra lo elegido.
  const [draft, setDraft] = useState<ClosingDraft>({
    decision: null, slot: { date: today(tz), time: null, durationMin: 30 }, serviceId: '', appointmentId: null,
    kind: 'control', reason: '', reviewOn: '', responsibleUserId: session.user.id, note: '', stepIds: [], followUpIds: [],
  })
  const [problems, setProblems] = useState<Record<string, string>>({})
  const locked = isApiError(error, 'network')
  const set = (patch: Partial<ClosingDraft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setProblems({})
    onEdit()
  }

  const from = today(tz)
  const { data: appointments = [] } = useAppointments(
    { from: dayRange(from, tz).from, to: dayRange(addDays(from, 365), tz).from, patientId: encounter.patientId },
    { enabled: opened },
  )
  const now = useNow()
  const candidate = appointments.find((a) => a.start > now && a.attention === 'scheduled' && a.id !== encounter.appointmentId)
  const open = followUps.filter(isOpen)
  const describeStart = (start: string) =>
    `${formatRelativeDate(localDateOf(start, tz), tz).toLowerCase()}, ${localTimeOf(start, tz)}`

  const submit = (acceptWarnings = false, slot: SlotValue = draft.slot) => {
    if (!draft.decision) return setProblems({ decision: 'Elegí cómo sigue' })
    let outcome: CloseEncounterInput['outcome']
    if (draft.decision === 'on_demand') outcome = { type: 'on_demand', note: draft.note }
    else if (draft.decision === 'follow_up') {
      const { kind, reason, reviewOn, responsibleUserId } = draft
      outcome = { type: 'follow_up', kind, reason, reviewOn, responsibleUserId }
    } else if (draft.appointmentId) outcome = { type: 'scheduled', appointmentId: draft.appointmentId }
    else {
      if (!slot.time) return setProblems({ slot: 'Elegí un horario' })
      const start = toInstant(slot.date, slot.time, tz)
      outcome = {
        type: 'scheduled',
        appointment: { start, end: addMinutes(start, slot.durationMin), serviceId: draft.serviceId || undefined, acceptWarnings },
      }
    }
    const input = {
      outcome,
      completedStepIds: hasProcedures ? draft.stepIds.filter((id) => pendingSteps.some((s) => s.id === id)) : [],
      resolvedFollowUpIds: draft.followUpIds.filter((id) => open.some((f) => f.id === id)),
    }
    const result = closeEncounterSchema.safeParse({ version: 0, ...input })
    if (!result.success) {
      return setProblems(Object.fromEntries(result.error.issues.map((i) => [String(i.path.at(-1)), i.message])))
    }
    onSubmit(input)
  }

  const action = !draft.decision
    ? 'Cerrar consulta'
    : draft.decision === 'scheduled'
      ? 'Agendar y cerrar'
      : draft.decision === 'follow_up'
        ? 'Dejar seguimiento y cerrar'
        : 'Cerrar a demanda'

  return (
    <Sheet opened={opened} onClose={onClose} title="Cerrar la consulta">
      <Fields disabled={locked || isPending}>
        <Radio.Group
          label="¿Cómo sigue?"
          value={draft.decision}
          onChange={(value) => set({ decision: value as ClosingDraft['decision'] })}
          error={problems.decision}
        >
          <Stack gap="md" my="sm">
            <Radio value="scheduled" label="Agendar el próximo turno" />
            <Radio value="follow_up" label="Dejar seguimiento" description="Aparece en Pendientes y no ocupa horario" />
            <Radio value="on_demand" label="Atención a demanda" description="Vuelve cuando quiera. No crea un pendiente" />
          </Stack>
        </Radio.Group>

        {draft.decision === 'scheduled' && (
          <>
            {candidate && (
              <ChipGroup label="Turno que ya tiene">
                <Chip
                  selected={draft.appointmentId === candidate.id}
                  onClick={() => set({ appointmentId: draft.appointmentId ? null : candidate.id })}
                >
                  Usar el que ya tiene: {describeStart(candidate.start)}
                </Chip>
              </ChipGroup>
            )}
            {!draft.appointmentId && (
              <>
                <NativeSelect
                  label="Servicio"
                  value={draft.serviceId}
                  onChange={(e) => {
                    const service = services.find((s) => s.id === e.currentTarget.value)
                    set({
                      serviceId: service?.id ?? '',
                      slot: service ? { ...draft.slot, durationMin: service.durationMin } : draft.slot,
                    })
                  }}
                  data={[{ value: '', label: 'Sin elegir' }, ...services.map((s) => ({ value: s.id, label: s.name }))]}
                />
                <SlotPicker value={draft.slot} professionalId={encounter.professionalId} onChange={(slot) => set({ slot })} />
                {problems.slot && (
                  <Text c="danger" size="sm" role="alert">
                    {problems.slot}
                  </Text>
                )}
              </>
            )}
          </>
        )}

        {draft.decision === 'follow_up' && (
          <>
            <ChipGroup label="Qué hay que retomar">
              {KINDS.map((kind) => (
                <Chip key={kind} selected={draft.kind === kind} onClick={() => set({ kind })}>
                  {KIND_LABELS[kind]}
                </Chip>
              ))}
            </ChipGroup>
            <TextInput label="Para qué" placeholder="Por ejemplo, ver cómo quedó el labio superior" autoComplete="off" value={draft.reason} onChange={(e) => set({ reason: e.currentTarget.value })} error={problems.reason} />
            <ReviewDate value={draft.reviewOn} onChange={(reviewOn) => set({ reviewOn })} error={problems.reviewOn} />
            <NativeSelect
              label="Quién se ocupa"
              description={
                assignees.find((a) => a.userId === draft.responsibleUserId)?.clinical === false
                  ? 'Ve a quién llamar y cuándo, sin el motivo'
                  : undefined
              }
              value={draft.responsibleUserId}
              onChange={(e) => set({ responsibleUserId: e.currentTarget.value })}
              data={assignees.map((a) => ({ value: a.userId, label: a.name }))}
              error={problems.responsibleUserId}
            />
          </>
        )}

        {draft.decision === 'on_demand' && (
          <Textarea label="Qué acordaron" description="Opcional" autosize minRows={2} value={draft.note} onChange={(e) => set({ note: e.currentTarget.value })} error={problems.note} />
        )}

        {hasProcedures && pendingSteps.length > 0 && (
          <Checkbox.Group label="¿Se hizo hoy algún paso del plan?" value={draft.stepIds} onChange={(stepIds) => set({ stepIds })}>
            <Stack gap="md" mt="sm">
              {pendingSteps.map((step) => (
                <Checkbox key={step.id} value={step.id} label={step.title} />
              ))}
            </Stack>
          </Checkbox.Group>
        )}
        {open.length > 0 && (
          <Checkbox.Group label="¿Esta visita resuelve algo pendiente?" value={draft.followUpIds} onChange={(followUpIds) => set({ followUpIds })}>
            <Stack gap="md" mt="sm">
              {open.map((f) => (
                <Checkbox key={f.id} value={f.id} label={f.reason} description={`${KIND_LABELS[f.kind]}, para el ${formatRelativeDate(f.reviewOn, tz).toLowerCase()}`} />
              ))}
            </Stack>
          </Checkbox.Group>
        )}
      </Fields>

      {locked ? (
        <Alert color="warning" role="alert" title="No sabemos si se guardó">
          Se cortó la conexión. Tocá «Reintentar»: si ya estaba cerrada, no se va a duplicar nada.
        </Alert>
      ) : (
        <SaveIssue
          error={error}
          isPending={isPending}
          acceptLabel="Agendar igual y cerrar"
          onAccept={() => submit(true)}
          onAlternative={(slot: Slot) =>
            set({ slot: { ...draft.slot, date: localDateOf(slot.start, tz), time: localTimeOf(slot.start, tz) } })
          }
        />
      )}
      <Text size="sm" c="dimmed">
        Una vez cerrada se puede corregir, y el original se conserva.
      </Text>
      <SheetFooter>
        <Button size="lg" loading={isPending} onClick={() => submit()}>
          {locked ? 'Reintentar' : action}
        </Button>
        <Button variant="subtle" disabled={locked || isPending} onClick={onClose}>
          Seguir escribiendo
        </Button>
      </SheetFooter>
    </Sheet>
  )
}
