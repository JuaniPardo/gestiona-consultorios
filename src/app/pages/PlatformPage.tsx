import { Button, Text } from '@mantine/core'
import { useQuery } from '@tanstack/react-query'
import { hasPlatformPermission } from '@/core/auth/permissions'
import { useSession } from '@/core/auth/SessionProvider'
import { request } from '@/core/http/client'
import { IS_DEMO } from '@/core/mode'
import type { Organization } from '@/core/organization/types'
import { Page, Section } from '@/shared/Page'
import { ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { AccountList } from '../AccountList'
import classes from './centered.module.css'

/** Administrar la plataforma no da acceso a turnos, pacientes ni historias. */
export function PlatformPage() {
  const { session, signOut } = useSession()
  const allowed = hasPlatformPermission(session?.user.platformRole, 'platform.organizations.manage')
  const { data, error, refetch } = useQuery({
    queryKey: ['platform', 'organizations'],
    queryFn: () => request<Organization[]>('/platform/organizations'),
    enabled: allowed,
  })
  return (
    <main className={classes.page}>
      {allowed ? (
        <Page title="Plataforma">
          <Text c="dimmed" mb="md">
            Desde acá se administran las instituciones. Los turnos, las pacientes y las historias no son visibles con
            este rol.
          </Text>
          {error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : !data ? (
            <LoadingState />
          ) : (
            <ul className={classes.list}>
              {data.map((o) => (
                <li key={o.id}>
                  <strong>{o.name}</strong>
                  <span>{o.status === 'active' ? 'Activa' : 'Suspendida'}</span>
                </li>
              ))}
            </ul>
          )}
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
