import { Alert, Button, PasswordInput, Stack, TextInput } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { homePath } from './homePath'

export function LoginForm() {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const session = await signIn({ email, password })
      // Quien abrió un enlace directo sigue en esa pantalla.
      if (!window.location.pathname.includes('/o/')) void navigate(homePath(session), { replace: true })
    } catch (e) {
      setError(
        isApiError(e, 'network') ? 'No hay conexión. Probá de nuevo.'
        : isApiError(e) ? e.message
        : 'Algo falló. Probá de nuevo.',
      )
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Stack>
        {error && <Alert color="danger" role="alert">{error}</Alert>}
        <TextInput
          label="Correo" type="email" name="email" autoComplete="username" autoCapitalize="none" required
          value={email} onChange={(e) => setEmail(e.currentTarget.value)}
        />
        <PasswordInput
          label="Contraseña" name="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <Button type="submit" loading={busy}>
          Ingresar
        </Button>
      </Stack>
    </form>
  )
}
