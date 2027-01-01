import { Alert, Button, Textarea, TextInput } from '@mantine/core'
import { useRef, useState, type FormEvent } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { today } from '@/core/time'
import { Fields } from '@/shared/Fields'
import { SheetFooter } from '@/shared/Sheet'
import { initialSummarySchema } from '../schemas'
import { useAddInitialSummary } from '../service'

/** HC-01. Lo anterior al sistema, resumido y con su procedencia. */
export interface SummaryDraft {
  text: string
  asOf: string
  source: string
}

interface InitialSummaryFormProps {
  patientId: string
  /** Lo escrito antes de cerrar el panel. Vive solo en memoria: es clínico. */
  draft: SummaryDraft | null
  onDraft: (draft: SummaryDraft | null) => void
  onDone: () => void
}

export function InitialSummaryForm({ patientId, draft, onDraft, onDone }: InitialSummaryFormProps) {
  const { organization } = useOrganization()
  const max = today(organization.timezone)
  const [values, setValues] = useState<SummaryDraft>(draft ?? { text: '', asOf: max, source: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idempotencyKey = useRef(newId())
  const save = useAddInitialSummary(patientId)

  const locked = isApiError(save.error, 'network')
  const finish = () => {
    onDraft(null)
    onDone()
  }

  const set = (name: keyof typeof values) => (event: { currentTarget: { value: string } }) => {
    const next = { ...values, [name]: event.currentTarget.value }
    setValues(next)
    onDraft(next)
    setErrors({ ...errors, [name]: '' })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = initialSummarySchema.safeParse(values)
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message])))
      return
    }
    save.mutate({ input: values, idempotencyKey: idempotencyKey.current }, {
      onSuccess: finish,
      // Puede haberse guardado: al reabrir manda lo que muestre la ficha.
      onError: (error) => isApiError(error, 'network') && onDraft(null),
    })
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Fields disabled={locked || save.isPending}>
        <Textarea label="Resumen" description="Lo importante, sin transcribir toda la historia" autosize minRows={4} value={values.text} onChange={set('text')} error={errors.text} />
        <TextInput type="date" label="Información al" max={max} value={values.asOf} onChange={set('asOf')} error={errors.asOf} />
        <TextInput label="De dónde sale" placeholder="Ficha en papel, relato de la paciente…" value={values.source} onChange={set('source')} error={errors.source} autoComplete="off" />
      </Fields>
      <Alert color="warning">Revisalo antes de guardar. En esta versión todavía no se puede corregir.</Alert>
      {save.error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : 'Todavía no está guardado'}>
          {locked ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardado, no se va a duplicar.' : isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button type="submit" size="lg" loading={save.isPending}>
          {locked ? 'Reintentar' : 'Guardar resumen'}
        </Button>
        <Button variant="subtle" onClick={finish}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
