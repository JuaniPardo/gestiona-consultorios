import { Alert, Button, Stack, Textarea, TextInput } from '@mantine/core'
import { useRef, useState, type FormEvent } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { today } from '@/core/time'
import { SheetFooter } from '@/shared/Sheet'
import { initialSummarySchema } from '../schemas'
import { useAddInitialSummary } from '../service'

/** HC-01. Lo anterior al sistema, resumido y con su procedencia. */
export function InitialSummaryForm({ patientId, onDone }: { patientId: string; onDone: () => void }) {
  const { organization } = useOrganization()
  const max = today(organization.timezone)
  const [values, setValues] = useState({ text: '', asOf: max, source: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idempotencyKey = useRef(newId())
  const save = useAddInitialSummary(patientId)

  const set = (name: keyof typeof values) => (event: { currentTarget: { value: string } }) => {
    setValues({ ...values, [name]: event.currentTarget.value })
    setErrors({ ...errors, [name]: '' })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = initialSummarySchema.safeParse(values)
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message])))
      return
    }
    save.mutate({ input: values, idempotencyKey: idempotencyKey.current }, { onSuccess: onDone })
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Stack gap="md">
        <Textarea label="Resumen" description="Lo importante, sin transcribir toda la historia" autosize minRows={4} value={values.text} onChange={set('text')} error={errors.text} />
        <TextInput type="date" label="Información al" max={max} value={values.asOf} onChange={set('asOf')} error={errors.asOf} />
        <TextInput label="De dónde sale" placeholder="Ficha en papel, relato de la paciente…" value={values.source} onChange={set('source')} error={errors.source} autoComplete="off" />
      </Stack>
      <Alert color="warning">Revisalo antes de guardar. En esta versión todavía no se puede corregir.</Alert>
      {save.error && (
        <Alert color="danger" role="alert" title="Todavía no está guardado">
          {isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button type="submit" size="lg" loading={save.isPending}>
          Guardar resumen
        </Button>
        <Button variant="subtle" onClick={onDone}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
