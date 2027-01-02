import { Stack } from '@mantine/core'
import type { ReactNode } from 'react'

/** Campos de un formulario, que se bloquean juntos mientras se guarda o si no se sabe si se guardó. */
export function Fields({ disabled, children }: { disabled: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={disabled} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <Stack gap="md">{children}</Stack>
    </fieldset>
  )
}
