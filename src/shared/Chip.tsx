import { UnstyledButton } from '@mantine/core'
import type { ReactNode } from 'react'
import classes from './Chip.module.css'

interface ChipProps {
  selected?: boolean
  onClick: () => void
  children: ReactNode
  detail?: string
  label?: string
  disabled?: boolean
}

/** Opción táctil de 44 px. Anuncia si está elegida, no depende del color. */
export function Chip({ selected = false, onClick, children, detail, label, disabled }: ChipProps) {
  return (
    <UnstyledButton type="button" className={classes.chip} aria-pressed={selected} aria-label={label} disabled={disabled} onClick={onClick}>
      {children}
      {detail && <small>{detail}</small>}
    </UnstyledButton>
  )
}

export function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={classes.group}>
      {children}
    </div>
  )
}
