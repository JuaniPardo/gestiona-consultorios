import { Alert, Checkbox, TextInput } from '@mantine/core'
import { isApiError } from '@/core/http/client'

interface Owner {
  email: string
  isDoctor: boolean
}

export function OwnerFields({ value, onChange, error }: { value: Owner; onChange: (patch: Partial<Owner>) => void; error?: string }) {
  return (
    <>
      <TextInput
        label="Correo de Google de la persona titular" type="email" inputMode="email" autoCapitalize="none" autoComplete="off"
        value={value.email} onChange={(e) => onChange({ email: e.currentTarget.value })} error={error}
      />
      <Checkbox
        label="También atiende pacientes" description="Va a tener su propia agenda y las historias de sus pacientes."
        checked={value.isDoctor} onChange={(e) => onChange({ isDoctor: e.currentTarget.checked })}
      />
    </>
  )
}

export const ChangeError = ({ error }: { error: unknown }) =>
  error ? <Alert color="danger" role="alert">{isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.'}</Alert> : null

export const InvitationReady = ({ email }: { email: string }) => (
  <Alert color="success" role="status" title="Invitación lista">
    No se envía ningún correo: avisale a {email} que entre a {window.location.origin} y toque «Continuar con Google». Vale 14 días.
  </Alert>
)
