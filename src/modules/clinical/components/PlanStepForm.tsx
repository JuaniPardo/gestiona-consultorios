import { Alert, Button, Radio, Stack, Textarea, TextInput } from '@mantine/core'
import { useRef, useState, type FormEvent } from 'react'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { Fields } from '@/shared/Fields'
import { SheetFooter } from '@/shared/Sheet'
import { planStepInputSchema } from '../schemas'
import { useChangePlan } from '../service'
import type { PlanStep } from '../types'

export interface PlanStepDraft {
  values: { title: string; timeframe: string; note: string }
  status: string | null
}

interface PlanStepFormProps {
  patientId: string
  encounterId?: string
  baseRevision: number
  /** Con paso edita; sin paso agrega. */
  step?: PlanStep
  /** Lo escrito antes de cerrar el panel. */
  draft?: PlanStepDraft
  onDraft: (draft: PlanStepDraft | undefined) => void
  onDone: () => void
}

/** Lo escrito queda solo en memoria: es clínico y no va a los borradores del dispositivo. */
export function PlanStepForm({ patientId, encounterId, baseRevision, step, draft, onDraft, onDone }: PlanStepFormProps) {
  const [values, setValues] = useState(
    draft?.values ?? { title: step?.title ?? '', timeframe: step?.timeframe ?? '', note: step?.note ?? '' },
  )
  // Sin elección previa: conversar y acordar no son lo mismo y hay que decirlo.
  const [status, setStatus] = useState<string | null>(draft?.status ?? null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idempotencyKey = useRef(newId())
  const save = useChangePlan(patientId)

  const locked = isApiError(save.error, 'network')
  const finish = () => {
    onDraft(undefined)
    onDone()
  }

  const set = (name: keyof typeof values) => (event: { currentTarget: { value: string } }) => {
    const next = { ...values, [name]: event.currentTarget.value }
    setValues(next)
    onDraft({ values: next, status })
    setErrors({ ...errors, [name]: '' })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = planStepInputSchema.safeParse(values)
    const found = result.success ? {} : Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]))
    if (!step && !status) found.status = 'Elegí una opción'
    setErrors(found)
    if (Object.keys(found).length) return
    save.mutate(
      {
        baseRevision,
        encounterId,
        idempotencyKey: idempotencyKey.current,
        change: step
          ? { type: 'edit', stepId: step.id, ...values }
          : { type: 'add', status: status as 'discussed' | 'agreed', ...values },
      },
      {
        onSuccess: finish,
        // Puede haberse guardado: al reabrir manda lo que muestre el plan.
        onError: (error) => isApiError(error, 'network') && onDraft(undefined),
      },
    )
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Fields disabled={locked || save.isPending}>
        <TextInput label="Paso" placeholder="Por ejemplo, control de labios" value={values.title} onChange={set('title')} error={errors.title} autoComplete="off" />
        {!step && (
          <Radio.Group
            label="¿En qué quedaron?"
            value={status}
            onChange={(value) => {
              setStatus(value)
              onDraft({ values, status: value })
              setErrors({ ...errors, status: '' })
            }}
            error={errors.status}
          >
            <Stack gap="sm" my="sm">
              <Radio value="discussed" label="Lo conversamos, falta decidir" />
              <Radio value="agreed" label="Lo acordamos" />
            </Stack>
          </Radio.Group>
        )}
        <TextInput label="Plazo" description="Opcional. No reserva un turno" placeholder="Por ejemplo, en 4 meses" value={values.timeframe} onChange={set('timeframe')} error={errors.timeframe} autoComplete="off" />
        <Textarea label="Nota" description="Opcional" autosize minRows={2} value={values.note} onChange={set('note')} error={errors.note} />
      </Fields>
      {save.error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : 'Todavía no está guardado'}>
          {locked ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardado, no se va a duplicar.' : isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button type="submit" size="lg" loading={save.isPending}>
          {locked ? 'Reintentar' : step ? 'Guardar cambios' : 'Agregar al plan'}
        </Button>
        <Button variant="subtle" onClick={finish}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
