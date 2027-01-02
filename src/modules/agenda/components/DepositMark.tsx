import classes from './DepositMark.module.css'

interface DepositMarkProps {
  tone: 'success' | 'neutral'
  /** Solo si el texto no está al lado. */
  label?: string
}

/** Lleno si está señado, punteado si no: se distingue también sin ver el color. */
export function DepositMark({ tone, label }: DepositMarkProps) {
  return (
    <span className={classes.mark} data-received={tone === 'success' || undefined} {...(label ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true })}>
      $
    </span>
  )
}
