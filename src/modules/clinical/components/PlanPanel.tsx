import { ActionIcon, Alert, Button, Collapse, Menu, Radio, Stack, Text } from '@mantine/core'
import { CircleCheck, CircleDashed, CircleDot, Ellipsis, Plus, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { describeDifference, formatHistoryInstant, STATUS_LABELS } from '../domain/labels'
import { canMove, diffPlans } from '../domain/plan'
import type { PlanChangeInput } from '../schemas'
import { useChangePlan } from '../service'
import type { ClinicalRecord, EncounterView, PlanStep, PlanStepStatus } from '../types'
import classes from './clinical.module.css'
import { PlanStepForm, type PlanStepDraft } from './PlanStepForm'

/** Primero lo que falta hacer: es lo que se viene a buscar. */
const GROUPS: { status: PlanStepStatus; icon: LucideIcon }[] = [
  { status: 'agreed', icon: CircleDot },
  { status: 'discussed', icon: CircleDashed },
  { status: 'done', icon: CircleCheck },
]

type Panel = { type: 'add' } | { type: 'edit'; step: PlanStep } | { type: 'complete'; step: PlanStep }

interface PlanPanelProps {
  record: ClinicalRecord
  patientId: string
  /** Consulta abierta: lo que se decida queda anotado en ella. */
  encounterId?: string
}

export function PlanPanel({ record, patientId, encounterId }: PlanPanelProps) {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const canWrite = can('clinical_records.write')
  const [panel, setPanel] = useState<Panel | null>(null)
  // Cerrar el panel sin querer no borra lo escrito. Solo en memoria, por ser clínico.
  const [drafts, setDrafts] = useState<Record<string, PlanStepDraft | undefined>>({})
  const [showHistory, setShowHistory] = useState(false)
  const change = useChangePlan(patientId)

  const { planRevisions, encounters } = record
  const current = planRevisions.at(-1)
  const steps = current?.steps ?? []
  const visit = (id?: string) => encounters.find((e) => e.id === id)

  const apply = (input: PlanChangeInput, onSuccess?: () => void) =>
    change.mutate(
      { baseRevision: current?.revision ?? 0, change: input, encounterId, idempotencyKey: newId() },
      { onSuccess },
    )

  return (
    <section className={classes.block}>
      <header>
        <h2>Plan</h2>
        {canWrite && (
          <Button variant="light" leftSection={<Plus size={18} aria-hidden />} onClick={() => setPanel({ type: 'add' })}>
            Agregar paso
          </Button>
        )}
      </header>

      {change.error && !panel && (
        <Alert color="danger" role="alert" title="Revisá el plan" my="sm">
          {isApiError(change.error, 'network')
            ? 'Se cortó la conexión. Mirá si el cambio aparece antes de repetirlo.'
            : isApiError(change.error)
              ? change.error.message
              : 'No se pudo guardar. Probá de nuevo.'}
        </Alert>
      )}
      {!steps.length && <Text c="dimmed">Todavía no hay un plan. Agregá lo que conversen o acuerden.</Text>}

      {GROUPS.map(({ status, icon: Icon }) => {
        const group = steps.filter((s) => s.status === status)
        if (!group.length) return null
        return (
          <div key={status} className={classes.group} data-status={status}>
            <h3>
              <Icon size={18} aria-hidden />
              {STATUS_LABELS[status]}
            </h3>
            <ol className={classes.list}>
              {group.map((step) => (
                <li key={step.id} className={classes.step}>
                  <div>
                    <p>{step.timeframe && status !== 'done' ? `${step.title}, ${step.timeframe}` : step.title}</p>
                    {step.note && <p className={classes.muted}>{step.note}</p>}
                    {status === 'done' && <p className={classes.muted}>{doneText(visit(step.encounterId), tz)}</p>}
                  </div>
                  {canWrite && (
                    <StepActions
                      step={step}
                      steps={steps}
                      disabled={change.isPending}
                      onChange={apply}
                      onEdit={() => setPanel({ type: 'edit', step })}
                      onComplete={() => {
                        change.reset()
                        setPanel({ type: 'complete', step })
                      }}
                    />
                  )}
                </li>
              ))}
            </ol>
          </div>
        )
      })}

      {steps.some((s) => s.status === 'agreed') && (
        <Text size="sm" c="dimmed" mt="sm">
          Acordar un paso no reserva un turno.{encounterId && ' Lo que hagas hoy se marca al cerrar la consulta.'}
        </Text>
      )}

      {planRevisions.length > 0 && (
        <>
          <Button variant="subtle" mt="sm" px={0} aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? 'Ocultar cambios del plan' : 'Ver cambios del plan'}
          </Button>
          <Collapse expanded={showHistory}>
            <ol className={classes.list}>
              {planRevisions
                .map((revision, i) => ({ revision, differences: diffPlans(planRevisions[i - 1]?.steps ?? [], revision.steps) }))
                .reverse()
                .map(({ revision, differences }) => (
                  <li key={revision.id} className={classes.step}>
                    <div>
                      {differences.map(describeDifference).map((text) => (
                        <p key={text}>{text}</p>
                      ))}
                      <p className={classes.muted}>
                        {revision.authorName}, {formatHistoryInstant(revision.createdAt, tz).toLowerCase()}
                      </p>
                    </div>
                  </li>
                ))}
            </ol>
          </Collapse>
        </>
      )}

      <Sheet
        opened={panel?.type === 'add' || panel?.type === 'edit'}
        onClose={() => setPanel(null)}
        title={panel?.type === 'edit' ? 'Editar paso' : 'Agregar al plan'}
      >
        {(panel?.type === 'add' || panel?.type === 'edit') && (
          <PlanStepForm
            key={panel.type === 'edit' ? panel.step.id : 'add'}
            patientId={patientId}
            encounterId={encounterId}
            baseRevision={current?.revision ?? 0}
            step={panel.type === 'edit' ? panel.step : undefined}
            draft={drafts[panel.type === 'edit' ? panel.step.id : 'add']}
            onDraft={(draft) => setDrafts((all) => ({ ...all, [panel.type === 'edit' ? panel.step.id : 'add']: draft }))}
            onDone={() => setPanel(null)}
          />
        )}
      </Sheet>

      <Sheet opened={panel?.type === 'complete'} onClose={() => setPanel(null)} title="¿En qué visita se hizo?">
        {panel?.type === 'complete' && (
          <CompleteStep
            step={panel.step}
            encounters={encounters}
            isPending={change.isPending}
            error={change.error}
            onCancel={() => setPanel(null)}
            onSubmit={(encounterId) =>
              apply({ type: 'complete', stepId: panel.step.id, encounterId }, () => setPanel(null))
            }
          />
        )}
      </Sheet>
    </section>
  )
}

const doneText = (encounter: EncounterView | undefined, tz: string) =>
  encounter ? formatHistoryInstant(encounter.occurredAt, tz) : 'Visita no disponible'

interface StepActionsProps {
  step: PlanStep
  steps: PlanStep[]
  disabled: boolean
  onChange: (change: PlanChangeInput) => void
  onEdit: () => void
  onComplete: () => void
}

function StepActions({ step, steps, disabled, onChange, onEdit, onComplete }: StepActionsProps) {
  const stepId = step.id
  const up = canMove(steps, stepId, 'up')
  const down = canMove(steps, stepId, 'down')
  return (
    <Menu position="bottom-end" shadow="md" width={260} classNames={{ item: classes.menuItem }}>
      <Menu.Target>
        <ActionIcon aria-label={`Opciones de ${step.title}`} disabled={disabled}>
          <Ellipsis size={20} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {step.status === 'discussed' && (
          <Menu.Item onClick={() => onChange({ type: 'set_status', stepId, status: 'agreed' })}>Pasar a acordado</Menu.Item>
        )}
        {step.status !== 'done' && <Menu.Item onClick={onComplete}>Marcar como realizado</Menu.Item>}
        {step.status === 'agreed' && (
          <Menu.Item onClick={() => onChange({ type: 'set_status', stepId, status: 'discussed' })}>Volver a conversado</Menu.Item>
        )}
        {step.status === 'done' && (
          <Menu.Item onClick={() => onChange({ type: 'set_status', stepId, status: 'agreed' })}>
            Corregir: todavía no se hizo
          </Menu.Item>
        )}
        {up && <Menu.Item onClick={() => onChange({ type: 'move', stepId, direction: 'up' })}>Subir</Menu.Item>}
        {down && <Menu.Item onClick={() => onChange({ type: 'move', stepId, direction: 'down' })}>Bajar</Menu.Item>}
        {step.status !== 'done' && (
          <>
            <Menu.Item onClick={onEdit}>Editar</Menu.Item>
            <Menu.Divider />
            <Menu.Item color="danger" onClick={() => onChange({ type: 'remove', stepId })}>
              Quitar del plan
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  )
}

interface CompleteStepProps {
  step: PlanStep
  encounters: EncounterView[]
  isPending: boolean
  error: unknown
  onCancel: () => void
  onSubmit: (encounterId: string) => void
}

/** «Realizado» siempre apunta a una visita con procedimiento: no alcanza con tildarlo. */
function CompleteStep({ step, encounters, isPending, error, onCancel, onSubmit }: CompleteStepProps) {
  const { organization } = useOrganization()
  const options = encounters.filter((e) => e.procedures.length)
  const [encounterId, setEncounterId] = useState<string | null>(null)
  return (
    <>
      <Text>{step.title}</Text>
      {options.length ? (
        <Radio.Group label="Visitas con procedimientos" value={encounterId} onChange={setEncounterId}>
          <Stack gap="md" mt="sm">
            {options.map((e) => (
              <Radio
                key={e.id}
                value={e.id}
                label={formatHistoryInstant(e.occurredAt, organization.timezone)}
                description={e.procedures.map((p) => p.name).join(', ')}
              />
            ))}
          </Stack>
        </Radio.Group>
      ) : (
        <Text c="dimmed">Todavía no hay ninguna visita con un procedimiento registrado.</Text>
      )}
      {error !== null && (
        <Alert color="danger" role="alert">
          {isApiError(error) ? error.message : 'No se pudo guardar. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        {options.length > 0 && (
          <Button size="lg" disabled={!encounterId} loading={isPending} onClick={() => encounterId && onSubmit(encounterId)}>
            Marcar como realizado
          </Button>
        )}
        <Button variant="subtle" onClick={onCancel}>
          Volver
        </Button>
      </SheetFooter>
    </>
  )
}
