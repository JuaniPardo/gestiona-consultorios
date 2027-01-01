import { Text } from '@mantine/core'
import { formatProduct } from '../domain/labels'
import type { Procedure } from '../types'
import classes from './clinical.module.css'

export function Procedures({ procedures }: { procedures: Procedure[] }) {
  if (!procedures.length) return <Text>No se hizo ningún procedimiento.</Text>
  return (
    <ul className={classes.list}>
      {procedures.map((p, i) => (
        <li key={i}>
          <strong>{p.name}</strong>
          {p.zones.length > 0 && <div>{p.zones.join(', ')}</div>}
          {p.products.map((product, j) => (
            <div key={j} className={classes.muted}>
              {formatProduct(product)}
            </div>
          ))}
        </li>
      ))}
    </ul>
  )
}
