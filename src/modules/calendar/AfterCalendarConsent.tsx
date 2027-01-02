import { Navigate, useLocation } from 'react-router'
import { slugOfState } from './schemas'

/** Google vuelve siempre a la misma dirección: de acá se pasa a la pantalla de la institución. */
export function AfterCalendarConsent({ home }: { home: string }) {
  const { search } = useLocation()
  const slug = slugOfState(new URLSearchParams(search).get('state'))
  return <Navigate to={slug ? `/o/${slug}/google-calendar${search}` : home} replace />
}
