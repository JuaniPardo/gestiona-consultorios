import { ActionIcon, VisuallyHidden } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { Check, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useRefreshAgenda } from '../service'

const DONE_MS = 2_000
const FAILED = 'agenda-refresh-failed'

/** Vuelve a pedir turnos, calendarios y disponibilidad sin recargar la página ni perder lo que está abierto. */
export function RefreshButton() {
  const refresh = useRefreshAgenda()
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle')
  useEffect(() => {
    if (state !== 'done') return
    const timer = setTimeout(() => setState('idle'), DONE_MS)
    return () => clearTimeout(timer)
  }, [state])

  const run = async () => {
    setState('loading')
    try {
      await refresh()
      notifications.hide(FAILED)
      setState('done')
    } catch {
      setState('idle')
      notifications.show({ id: FAILED, color: 'danger', message: 'No se pudo actualizar la agenda. Revisá la conexión y probá de nuevo.' })
    }
  }

  return (
    <>
      <ActionIcon
        aria-label="Actualizar agenda"
        title="Actualizar agenda"
        style={{ flex: 'none' }}
        loading={state === 'loading'}
        onClick={() => void run()}
      >
        {state === 'done' ? <Check size={22} /> : <RefreshCw size={22} />}
      </ActionIcon>
      <VisuallyHidden role="status">{state === 'done' && 'Agenda actualizada'}</VisuallyHidden>
    </>
  )
}
