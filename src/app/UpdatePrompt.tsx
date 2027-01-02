import { Button, Group, Paper, Text } from '@mantine/core'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** Avisa que hay una versión nueva. Nunca recarga sola: podría haber una reserva a medias. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()
  if (!needRefresh) return null
  return (
    <Paper
      role="status"
      shadow="md"
      withBorder
      p="md"
      style={{ position: 'fixed', insetInline: 16, bottom: 'calc(88px + env(safe-area-inset-bottom))', zIndex: 400 }}
    >
      <Group justify="space-between">
        <Text size="sm">Hay una versión nueva de la demo.</Text>
        <Group gap="sm">
          <Button variant="subtle" onClick={() => setNeedRefresh(false)}>
            Después
          </Button>
          <Button onClick={() => void updateServiceWorker(true)}>Actualizar</Button>
        </Group>
      </Group>
    </Paper>
  )
}
