import { Alert, Button, Text, TextInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { Fields } from '@/shared/Fields'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { voidSchema } from '../schemas'
import { useVoidPhoto } from '../service'
import type { Photo } from '../types'

/** Retira una foto guardada por error, con su motivo. */
export function VoidPhoto({ photo }: { photo: Photo }) {
  const { organization, can } = useOrganization()
  const navigate = useNavigate()
  const [opened, setOpened] = useState(false)
  const [reason, setReason] = useState('')
  const [invalid, setInvalid] = useState('')
  const save = useVoidPhoto(photo.patientId)
  const locked = isApiError(save.error, 'network')
  if (!can('clinical_photos.write')) return null

  const gallery = `/o/${organization.slug}/pacientes/${photo.patientId}/fotos`
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = voidSchema.safeParse({ reason })
    if (!result.success) return setInvalid(result.error.issues[0]!.message)
    // Con la promesa y no con `onSuccess`: al releer, la foto ya no está y este panel se desmonta.
    save.mutateAsync({ photoId: photo.id, reason }).then(
      () => {
        notifications.show({ message: 'Foto anulada' })
        void navigate(gallery, { replace: true })
      },
      () => undefined,
    )
  }
  return (
    <div>
      <Button variant="subtle" color="danger" onClick={() => setOpened(true)}>
        Anular esta foto
      </Button>
      <Sheet opened={opened} onClose={() => setOpened(false)} title="Anular esta foto">
        <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
          <Text>
            Es para una foto guardada por error. Deja de verse en la ficha y no se puede usar ni recuperar desde la app.
            Queda constancia de quién la anuló y por qué.
          </Text>
          <Fields disabled={locked || save.isPending}>
            <TextInput
              label="Motivo"
              placeholder="Por ejemplo, era de otra visita"
              value={reason}
              error={invalid}
              onChange={(e) => {
                setReason(e.currentTarget.value)
                setInvalid('')
              }}
              autoComplete="off"
            />
          </Fields>
          {save.error && (
            <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se anuló' : 'La foto no se anuló'}>
              {locked ? 'Se cortó la conexión. Tocá «Reintentar».' : isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
            </Alert>
          )}
          <SheetFooter>
            <Button type="submit" size="lg" color="danger" loading={save.isPending}>
              {locked ? 'Reintentar' : 'Anular foto'}
            </Button>
          </SheetFooter>
        </form>
      </Sheet>
    </div>
  )
}
