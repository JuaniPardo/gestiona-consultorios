import { Alert, Button, type ButtonProps } from '@mantine/core'
import { useNavigate } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { useStartEncounter } from '../service'

interface StartEncounterButtonProps extends Pick<ButtonProps, 'variant'> {
  patientId: string
  /** Sin turno, la consulta se une al de hoy si hay uno. */
  appointmentId?: string
  children?: string
}

/** Abre la consulta, o la que ya estaba empezada: nunca quedan dos. */
export function StartEncounterButton({ patientId, appointmentId, variant, children = 'Registrar consulta' }: StartEncounterButtonProps) {
  const { organization } = useOrganization()
  const navigate = useNavigate()
  const start = useStartEncounter()
  return (
    <>
      <Button
        variant={variant}
        loading={start.isPending}
        onClick={() =>
          start.mutate(
            { patientId, appointmentId },
            { onSuccess: ({ id }) => void navigate(`/o/${organization.slug}/pacientes/${patientId}/consulta/${id}`) },
          )
        }
      >
        {children}
      </Button>
      {start.error && (
        <Alert color="danger" role="alert">
          {isApiError(start.error) ? start.error.message : 'No se pudo abrir la consulta. Probá de nuevo.'}
        </Alert>
      )}
    </>
  )
}
