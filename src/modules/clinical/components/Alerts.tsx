import { Alert, Button, Text, TextInput } from '@mantine/core'
import { Plus, TriangleAlert } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { Fields } from '@/shared/Fields'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { alertInputSchema } from '../schemas'
import { useAddAlert, useRetireAlert } from '../service'
import type { ClinicalAlert } from '../types'
import classes from './clinical.module.css'

/** Siempre a la vista. Sin alertas no dice «ninguna»: no haberla cargado no significa que no haya. */
export function Alerts({ alerts, patientId }: { alerts: ClinicalAlert[]; patientId: string }) {
  const { can } = useOrganization()
  const [opened, setOpened] = useState(false)
  // Solo en memoria, por ser clínico.
  const [text, setText] = useState('')
  const canWrite = can('clinical_records.write')
  return (
    <>
      {alerts.length > 0 ? (
        <Alert color="warning" icon={<TriangleAlert aria-hidden />}>
          {alerts.map((alert) => (
            <div key={alert.id}>Alerta: {alert.text}</div>
          ))}
          {canWrite && (
            <Button variant="subtle" color="dark" px={0} onClick={() => setOpened(true)}>
              Editar alertas
            </Button>
          )}
        </Alert>
      ) : (
        canWrite && (
          <Button variant="subtle" px={0} style={{ alignSelf: 'flex-start' }} leftSection={<Plus size={18} aria-hidden />} onClick={() => setOpened(true)}>
            Agregar alerta
          </Button>
        )
      )}
      <Sheet opened={opened} onClose={() => setOpened(false)} title="Alertas">
        <AlertsForm alerts={alerts} patientId={patientId} text={text} onText={setText} onDone={() => setOpened(false)} />
      </Sheet>
    </>
  )
}

interface AlertsFormProps {
  alerts: ClinicalAlert[]
  patientId: string
  text: string
  onText: (text: string) => void
  onDone: () => void
}

function AlertsForm({ alerts, patientId, text, onText, onDone }: AlertsFormProps) {
  const add = useAddAlert(patientId)
  const retire = useRetireAlert(patientId)
  const idempotencyKey = useRef(newId())
  const [invalid, setInvalid] = useState('')
  const error = add.error ?? retire.error
  const locked = isApiError(add.error, 'network')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = alertInputSchema.safeParse({ text })
    if (!result.success) return setInvalid(result.error.issues[0]!.message)
    add.mutate({ text, idempotencyKey: idempotencyKey.current }, {
      onSuccess: () => {
        onText('')
        onDone()
      },
    })
  }
  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      {alerts.length > 0 && (
        <ul className={classes.list}>
          {alerts.map((alert) => (
            <li key={alert.id} className={classes.step}>
              <p>{alert.text}</p>
              <Button variant="subtle" disabled={retire.isPending} aria-label={`Ya no corresponde: ${alert.text}`} onClick={() => retire.mutate(alert.id)}>
                Ya no corresponde
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Fields disabled={locked || add.isPending}>
        <TextInput
          label="Nueva alerta"
          description="Lo que hay que saber antes de atenderla"
          value={text}
          onChange={(e) => {
            onText(e.currentTarget.value)
            setInvalid('')
          }}
          error={invalid}
          autoComplete="off"
        />
      </Fields>
      {error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert">
          {locked ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardada, no se va a duplicar.' : isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <Text size="sm" c="dimmed">Las que retires dejan de mostrarse, pero queda registrado quién lo hizo.</Text>
      <SheetFooter>
        <Button type="submit" size="lg" loading={add.isPending}>
          {locked ? 'Reintentar' : 'Agregar alerta'}
        </Button>
        <Button variant="subtle" onClick={onDone}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
