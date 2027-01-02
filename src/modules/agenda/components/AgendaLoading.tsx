import { Button } from '@mantine/core'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { useProfessionals } from '@/modules/catalog/service'
import { EmptyState, LoadingState } from '@/shared/states'

/** Espera de la agenda. En un consultorio nuevo puede no haber todavía nadie que atienda: entonces no hay qué esperar. */
export function AgendaLoading({ label }: { label?: string }) {
  const { organization, can } = useOrganization()
  const { data } = useProfessionals()
  if (data?.length !== 0) return <LoadingState label={label} />
  return (
    <EmptyState
      title="Todavía no hay quien atienda"
      action={can('team.manage') && <Button component={Link} to={`/o/${organization.slug}/equipo`}>Invitar</Button>}
    >
      La agenda aparece cuando entra la primera médica del equipo.
    </EmptyState>
  )
}
