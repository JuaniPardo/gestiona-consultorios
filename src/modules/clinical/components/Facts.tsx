import type { ReactNode } from 'react'
import classes from './clinical.module.css'

/** Pares dato/valor. Lo que falta no se muestra: un vacío no significa «no tiene». */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className={classes.facts}>
      {items
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}
