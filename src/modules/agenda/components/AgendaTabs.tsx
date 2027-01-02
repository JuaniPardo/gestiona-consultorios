import { useEffect } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { pendingCount } from '@/modules/reconciliation/domain/pending'
import { useReconciliationWeek } from '@/modules/reconciliation/service'
import { useExchangeWithGoogle } from '../service'
import classes from './AgendaTabs.module.css'
import { useWeek } from './useWeek'

/** Vistas de la agenda. Conserva la semana elegida al pasar de una a otra. */
export function AgendaTabs() {
  const { orgSlug } = useParams()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const { can } = useOrganization()
  const { week } = useWeek()
  // Al abrir la agenda se trae lo anotado en Google. El servidor limita cada cuánto consulta.
  const exchange = useExchangeWithGoogle()
  useEffect(exchange, [exchange])
  const canReconcile = can('appointments.reconcile')
  const { data } = useReconciliationWeek(week, { enabled: canReconcile })
  const base = `/o/${orgSlug}/agenda`
  const day = params.get('fecha')
  const search = (extra?: string) => {
    const text = [day && `fecha=${day}`, extra].filter(Boolean).join('&')
    return text && `?${text}`
  }
  const isList = params.get('vista') === 'lista'
  const pending = data ? pendingCount(data) : 0
  const tabs = [
    { label: 'Día', to: base, active: pathname === base },
    { label: 'Semana', to: `${base}/semana${search()}`, active: pathname.endsWith('/semana') && !isList },
    { label: 'Lista', to: `${base}/semana${search('vista=lista')}`, active: pathname.endsWith('/semana') && isList },
    ...(canReconcile
      ? [{ label: 'Completar turnos', to: `${base}/completar${search()}`, active: pathname.endsWith('/completar'), pending }]
      : []),
  ]
  return (
    <nav className={classes.tabs} aria-label="Vistas de la agenda">
      {tabs.map((tab) => (
        <Link key={tab.label} to={tab.to} className={classes.tab} aria-current={tab.active ? 'page' : undefined}>
          {tab.label}
          {'pending' in tab && Boolean(tab.pending) && (
            <span className={classes.count}>
              {tab.pending}
              <span className={classes.hidden}> sin completar esta semana</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  )
}
