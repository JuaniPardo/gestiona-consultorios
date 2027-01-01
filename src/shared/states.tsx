import { Button, Loader, Text, Title } from '@mantine/core'
import { useEffect, useState, type ReactNode } from 'react'
import { isApiError } from '@/core/http/client'
import classes from './states.module.css'

/** Aparece recién a los 200 ms: una carga corta no debe parpadear. */
export function LoadingState({ label = 'Cargando' }: { label?: string }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 200)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className={classes.state} role="status" aria-label={label}>
      {visible && <Loader size="sm" />}
    </div>
  )
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={classes.state}>
      <Title order={2} size="h3">
        {title}
      </Title>
      {children && <Text c="dimmed">{children}</Text>}
      {action}
    </div>
  )
}

export function NoAccessState() {
  return <EmptyState title="No tenés acceso a esta sección">Pedile a la persona titular que revise tu rol.</EmptyState>
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (isApiError(error, 'permission_denied')) return <NoAccessState />
  return (
    <div role="alert">
      <EmptyState
        title="No pudimos cargar esto"
        action={onRetry && <Button onClick={onRetry}>Reintentar</Button>}
      >
        {isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.'}
      </EmptyState>
    </div>
  )
}
