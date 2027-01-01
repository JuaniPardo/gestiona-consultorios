import type { Branding } from '@/core/organization/types'
import classes from './BrandMark.module.css'

/** Logo de la organización o, si falta, su nombre compuesto con su tipografía. */
export function BrandMark({ branding, onDark = false }: { branding: Branding; onDark?: boolean }) {
  if (branding.logoUrl) return <img src={branding.logoUrl} alt={branding.displayName} height={40} />
  return (
    <div className={classes.mark} data-on-dark={onDark || undefined}>
      <span className={classes.monogram} aria-hidden>
        {branding.monogram}
      </span>
      <span className={classes.text}>
        <span className={classes.name}>{branding.displayName}</span>
        {branding.tagline && <span className={classes.tagline}>{branding.tagline}</span>}
      </span>
    </div>
  )
}
