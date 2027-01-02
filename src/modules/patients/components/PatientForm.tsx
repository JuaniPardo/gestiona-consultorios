import { Alert, Button, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { useRef, useState, type FormEvent } from 'react'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { Fields } from '@/shared/Fields'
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
  const [version, setVersion] = useState(patient?.version)
  const idempotencyKey = useRef(newId())
  const create = useCreatePatient()
  const update = useUpdatePatient()
  const { isPending, error, reset } = patient ? update : create
  // Sin respuesta no se sabe si la ficha quedó creada: solo cabe repetir lo mismo.
  const locked = !patient && isApiError(error, 'network')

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
    if (patient) {
      update.mutate(
        { id: patient.id, version: version!, input: values },
        {
          onSuccess: onDone,
          // Lo escrito queda; si la persona insiste, se guarda sobre la versión vigente.
          onError: (e) => {
            if (isApiError(e, 'version_mismatch')) setVersion((e.details as { current: Patient }).current.version)
          },
        },
      )
    } else {
      create.mutate({ input: values, idempotencyKey: idempotencyKey.current, acceptDuplicates }, { onSuccess: onDone })
    }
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
      <Fields disabled={locked || isPending}>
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
      </Fields>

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
          <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : undefined}>
            {locked
              ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardada, no se va a duplicar.'
              : isApiError(error, 'version_mismatch')
                ? 'Alguien cambió esta ficha mientras la editabas. Lo que escribiste sigue acá: revisalo y guardá otra vez para reemplazarla.'
                : isApiError(error)
                  ? error.message
                  : 'No se pudo guardar. Probá de nuevo.'}
          </Alert>
        )
      )}

      <SheetFooter>
        <Button type="submit" size="lg" loading={isPending}>
          {patient ? 'Guardar cambios' : locked ? 'Reintentar' : 'Crear paciente'}
        </Button>
        <Button variant="subtle" onClick={onCancel}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
