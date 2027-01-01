import { Alert, Button, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { useRef, useState, type FormEvent } from 'react'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { SheetFooter } from '@/shared/Sheet'
import { patientInputSchema, type PatientInput } from '../schemas'
import { useCreatePatient, useUpdatePatient } from '../service'
import type { DuplicateCandidate, Patient } from '../types'
import { PatientOption } from './PatientOption'

interface PatientFormProps {
  /** Con ficha edita; sin ficha crea. */
  patient?: Patient
  initial?: Partial<PatientInput>
  onDone: (patient: Patient) => void
  onCancel: () => void
  /** Guarda lo escrito para recuperarlo al volver de otra app. */
  onDraft?: (input: PatientInput) => void
}

const REASONS: Record<DuplicateCandidate['reason'], string> = {
  same_phone: 'Mismo teléfono',
  same_name: 'Mismo nombre',
}

export function PatientForm({ patient, initial, onDone, onCancel, onDraft }: PatientFormProps) {
  const [values, setValues] = useState<PatientInput>({
    firstName: patient?.firstName ?? '',
    lastName: patient?.lastName ?? '',
    phone: patient?.phone ?? '',
    email: patient?.email ?? '',
    administrativeNote: patient?.administrativeNote ?? '',
    ...initial,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idempotencyKey = useRef(newId())
  const create = useCreatePatient()
  const update = useUpdatePatient()
  const { isPending, error, reset } = patient ? update : create

  const set = (name: keyof PatientInput) => (event: { currentTarget: { value: string } }) => {
    const next = { ...values, [name]: event.currentTarget.value }
    setValues(next)
    setErrors((e) => ({ ...e, [name]: '' }))
    if (error) reset()
    onDraft?.(next)
  }

  const save = (acceptDuplicates = false) => {
    const result = patientInputSchema.safeParse(values)
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message])))
      return
    }
    const options = { onSuccess: onDone }
    if (patient) update.mutate({ id: patient.id, version: patient.version, input: values }, options)
    else create.mutate({ input: values, idempotencyKey: idempotencyKey.current, acceptDuplicates }, options)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // El formulario puede estar dentro de otro panel con su propio envío.
    event.stopPropagation()
    save()
  }

  const duplicates = isApiError(error, 'possible_duplicate')
    ? (error.details as { candidates: DuplicateCandidate[] }).candidates
    : null

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Stack gap="md">
        <TextInput label="Nombre" value={values.firstName} onChange={set('firstName')} error={errors.firstName} autoComplete="off" />
        <TextInput label="Apellido" description="Podés completarlo después" value={values.lastName} onChange={set('lastName')} error={errors.lastName} autoComplete="off" />
        <TextInput label="Teléfono" type="tel" inputMode="tel" value={values.phone} onChange={set('phone')} error={errors.phone} autoComplete="off" />
        {patient && (
          <>
            <TextInput label="Correo" type="email" value={values.email} onChange={set('email')} error={errors.email} autoComplete="off" />
            <Textarea
              label="Nota administrativa"
              description="La ve todo el equipo. No anotes datos clínicos."
              autosize
              minRows={2}
              value={values.administrativeNote}
              onChange={set('administrativeNote')}
              error={errors.administrativeNote}
            />
          </>
        )}
      </Stack>

      {duplicates ? (
        <Alert color="warning" role="alert" title="Ya hay una ficha parecida">
          <Stack gap="sm">
            {duplicates.map(({ patient: candidate, reason }) => (
              <PatientOption key={candidate.id} patient={candidate} detail={REASONS[reason]} onSelect={() => onDone(candidate)} />
            ))}
            <Text size="sm">Tocá la ficha para usarla, o creá otra si es una persona distinta.</Text>
            <Button variant="default" loading={isPending} onClick={() => save(true)}>
              Es otra persona, crear igual
            </Button>
          </Stack>
        </Alert>
      ) : (
        error && (
          <Alert color="danger" role="alert">
            {isApiError(error) ? error.message : 'No se pudo guardar. Probá de nuevo.'}
          </Alert>
        )
      )}

      <SheetFooter>
        <Button type="submit" size="lg" loading={isPending}>
          {patient ? 'Guardar cambios' : 'Crear paciente'}
        </Button>
        <Button variant="subtle" onClick={onCancel}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
