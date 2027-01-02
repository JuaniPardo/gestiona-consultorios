import { Anchor, Button, Stack } from '@mantine/core'
import { Link } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { IS_DEMO } from '@/core/mode'
import { Page } from '@/shared/Page'
import { NoAccessState } from '@/shared/states'
import classes from './centered.module.css'

/** Solo se llega acá con más de una pertenencia. */
export function OrganizationsPage() {
  const { session, signOut } = useSession()
  if (!session?.memberships.length) {
    return (
      <>
        <NoAccessState />
        {!IS_DEMO && <Button variant="subtle" onClick={signOut}>Salir</Button>}
      </>
    )
  }
  return (
    <main className={classes.page}>
      <Page title="Elegí una institución">
        <Stack>
          {session.memberships.map(({ organization }) => (
            <Anchor key={organization.id} component={Link} to={`/o/${organization.slug}/agenda`} size="lg">
              {organization.name}
            </Anchor>
          ))}
        </Stack>
      </Page>
    </main>
  )
}
