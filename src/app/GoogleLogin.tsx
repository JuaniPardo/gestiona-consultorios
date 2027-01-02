import { Alert, Button, Divider, Stack } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { GOOGLE_RETURN_PATH } from '@/core/auth/google'
import { useGoogleEnabled } from '@/core/auth/useGoogleEnabled'
import { useSession } from '@/core/auth/SessionProvider'
import type { Session } from '@/core/auth/types'
import { request } from '@/core/http/client'
import { LoadingState } from '@/shared/states'
import { homePath } from './homePath'
import { loginError } from './loginError'

/** Pantalla desde la que se fue a Google, para volver ahí. */
const RETURN_KEY = 'gc:volver-a'

/** Ya con sesión, en la dirección a la que devuelve Google. */
export function AfterGoogle({ session }: { session: Session }) {
  return <Navigate to={sessionStorage.getItem(RETURN_KEY) ?? homePath(session)} replace />
}

/** Botón para ir a Google, y lo que pasa al volver. No aparece si no está activado. */
export function GoogleLogin() {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const enabled = useGoogleEnabled()
  const returning = pathname === GOOGLE_RETURN_PATH
  const code = returning ? new URLSearchParams(search).get('code') : null
  const [error, setError] = useState<string | null>(returning && !code ? 'No se completó el ingreso con Google. Probá de nuevo.' : null)
  const [busy, setBusy] = useState(false)
  const used = useRef(false)

  useEffect(() => {
    // El código sirve una sola vez.
    if (!code || used.current) return
    used.current = true
    // Si entra, las rutas muestran `AfterGoogle`.
    signIn({ code }).catch((e: unknown) => {
      setError(loginError(e))
      // Saca el código usado de la dirección: recargar no lo repite.
      void navigate(GOOGLE_RETURN_PATH, { replace: true })
    })
  }, [code, signIn, navigate])

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      const { url } = await request<{ url: string }>('/auth/google/start', {
        method: 'POST',
        body: { returnTo: window.location.origin + GOOGLE_RETURN_PATH },
      })
      if (pathname.startsWith('/o/')) sessionStorage.setItem(RETURN_KEY, pathname + search)
      else if (!returning) sessionStorage.removeItem(RETURN_KEY)
      window.location.assign(url)
    } catch (e) {
      setError(loginError(e))
      setBusy(false)
    }
  }

  // Volver atrás desde Google muestra la pantalla tal como quedó.
  useEffect(() => {
    const onShow = () => setBusy(false)
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  if (code && !error) return <LoadingState label="Ingresando con Google" />
  return (
    <Stack mb="md">
      {error && <Alert color="danger" role="alert">{error}</Alert>}
      {enabled && (
        <>
          <Button variant="default" leftSection={<GoogleMark />} loading={busy} onClick={() => void start()}>
            Continuar con Google
          </Button>
          <Divider label="o con contraseña" />
        </>
      )}
    </Stack>
  )
}

/** El logo de Google lleva sus propios colores, sin adaptar a la marca. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
