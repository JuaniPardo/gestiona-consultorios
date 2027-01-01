import { Outlet, NavLink } from 'react-router'
import { useActiveMembership, useOrganization } from '@/core/auth/SessionProvider'
import { ROLE_LABELS } from '@/core/auth/permissions'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { BrandMark } from '@/shared/BrandMark'
import { NoAccessState } from '@/shared/states'
import classes from './OrganizationLayout.module.css'
import { NAVIGATION } from './navigation'

export function OrganizationLayout() {
  const membership = useActiveMembership()
  // La dirección puede nombrar una institución ajena: no confirmar que existe.
  if (!membership) return <NoAccessState />
  return (
    <BrandProvider branding={membership.organization.branding}>
      <Shell key={membership.organization.id} />
    </BrandProvider>
  )
}

function Shell() {
  const { organization, membership, session, can } = useOrganization()
  const items = NAVIGATION.filter(
    (item) =>
      (!item.permission || can(item.permission)) && (!item.module || organization.modules.includes(item.module)),
  )
  return (
    <div className={classes.shell}>
      <a className={classes.skip} href="#contenido">
        Ir al contenido
      </a>
      <nav className={classes.nav} aria-label="Principal">
        <div className={classes.brand}>
          <BrandMark branding={organization.branding} onDark />
        </div>
        {items.map(({ path, label, icon: Icon }) => (
          <NavLink key={path} to={path} className={classes.link}>
            <Icon size={22} strokeWidth={1.75} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}
        <div className={classes.account}>
          <strong>{session.user.name}</strong>
          <span>{membership.roles.map((role) => ROLE_LABELS[role]).join(' y ')}</span>
        </div>
      </nav>
      <main id="contenido" className={classes.main} tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  )
}
