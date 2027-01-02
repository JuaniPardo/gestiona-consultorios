import { Button, Text } from '@mantine/core'
import { hasPlatformPermission } from '@/core/auth/permissions'
import { useSession } from '@/core/auth/SessionProvider'
import { IS_DEMO } from '@/core/mode'
import { NewOrganization } from '@/modules/platform/NewOrganization'
import { OrganizationRow } from '@/modules/platform/OrganizationRow'
import { usePlatformOrganizations } from '@/modules/platform/service'
import { Page, Section } from '@/shared/Page'
import { ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { AccountList } from '../AccountList'
import classes from './centered.module.css'

/** Administrar la plataforma no da acceso a turnos, pacientes ni historias. */
export function PlatformPage() {
  const { session, signOut } = useSession()
  const allowed = hasPlatformPermission(session?.user.platformRole, 'platform.organizations.manage')
  const { data, error, refetch } = usePlatformOrganizations(allowed)
  return (
    <main className={classes.page}>
      {allowed ? (
        <Page title="Administración general">
          <Text c="dimmed" mb="lg">
            Desde acá se crean y suspenden los consultorios. Los turnos, las pacientes y las historias no se ven con este rol.
          </Text>
          {/* La demo no tiene cuentas reales que invitar. */}
          {!IS_DEMO && <NewOrganization />}
          <Section title="Consultorios">
            {error && !data ? (
              <ErrorState error={error} onRetry={() => void refetch()} />
            ) : !data ? (
              <LoadingState />
            ) : (
              <ul className={classes.list}>{data.map((o) => <OrganizationRow key={o.id} organization={o} />)}</ul>
            )}
          </Section>
        </Page>
      ) : (
        <NoAccessState />
      )}
      {IS_DEMO ? (
        <Section title="Probar con otro rol">
          <AccountList />
        </Section>
      ) : (
        <Button variant="subtle" onClick={signOut}>
          Salir
        </Button>
      )}
    </main>
  )
}
