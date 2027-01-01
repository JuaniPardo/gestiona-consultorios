import { Alert, Button, Stack, Text } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { formatRelativeDate, localDateOf, localTimeOf } from '@/core/time'
import { Chip, ChipGroup } from '@/shared/Chip'
import type { AvailabilityWarningDetails, Slot, SlotTakenDetails } from '../types'

interface SaveIssueProps {
  error: unknown
  isPending: boolean
  /** «Agendar igual», «Mover igual»… */
  acceptLabel: string
  onAccept: () => void
  onAlternative: (slot: Slot) => void
}

/** Explica por qué no se guardó y ofrece la salida. Lo escrito nunca se pierde. */
export function SaveIssue({ error, isPending, acceptLabel, onAccept, onAlternative }: SaveIssueProps) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  if (!error) return null

  if (isApiError(error, 'slot_taken')) {
    const { alternatives } = error.details as SlotTakenDetails
    return (
      <Alert color="warning" role="alert" title="Ese horario se acaba de ocupar o ya no alcanza">
        <Stack gap="sm">
          <Text size="sm">
            {alternatives.length ? 'Tus datos siguen acá. Estos están libres:' : 'Tus datos siguen acá. Probá con otro día.'}
          </Text>
          <ChipGroup label="Horarios alternativos">
            {alternatives.map((slot) => (
              <Chip key={slot.start} detail={formatRelativeDate(localDateOf(slot.start, tz), tz)} onClick={() => onAlternative(slot)}>
                {localTimeOf(slot.start, tz)}
              </Chip>
            ))}
          </ChipGroup>
        </Stack>
      </Alert>
    )
  }

  if (isApiError(error, 'availability_warning')) {
    const { warnings } = error.details as AvailabilityWarningDetails
    return (
      <Alert color="warning" role="alert" title="Antes de seguir, revisá esto">
        <Stack gap="sm">
          {warnings.map((w) => (
            <Text key={w.message} size="sm">
              {w.message}
            </Text>
          ))}
          <Button color="warning" loading={isPending} onClick={onAccept}>
            {acceptLabel}
          </Button>
        </Stack>
      </Alert>
    )
  }

  return (
    <Alert color="danger" role="alert" title="Todavía no está guardado">
      {isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.'}
    </Alert>
  )
}
