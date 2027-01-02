import type { Branding } from '@/core/organization/types'
import { assetUrl } from '@/core/theme/assets'
import classes from './BrandMark.module.css'

interface BrandMarkProps {
  branding: Branding
  onDark?: boolean
  /** Espacio chico: símbolo y nombre en lugar del logo completo. */
  compact?: boolean
}

/** Logo de la organización o, si falta, su nombre compuesto con su tipografía. */
export function BrandMark({ branding, onDark = false, compact = false }: BrandMarkProps) {
  const { assets } = branding
  const logo = onDark ? assets?.logoOnDark : assets?.logoOnLight
  const isotype = onDark ? assets?.isotypeOnDark : assets?.isotypeOnLight
  if (logo && !compact) return <img className={classes.logo} src={assetUrl(logo)} alt={branding.displayName} />
  return (
    <div className={classes.mark} data-on-dark={onDark || undefined}>
      {isotype ? (
        <img className={classes.isotype} src={assetUrl(isotype)} alt="" />
      ) : (
        <span className={classes.monogram} aria-hidden>
          {branding.monogram}
        </span>
      )}
      <span className={classes.text}>
        <span className={classes.name}>{branding.displayName}</span>
        {branding.tagline && <span className={classes.tagline}>{branding.tagline}</span>}
      </span>
    </div>
  )
}
