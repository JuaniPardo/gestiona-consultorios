import { Alert, Button, Text } from '@mantine/core'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { localTimeOf } from '@/core/time'
import { formatHistoryInstant } from '../domain/labels'
import type { ClinicalRecord } from '../types'
import { StartEncounterButton } from './StartEncounterButton'

/** Empezar la consulta, o volver a la que quedó abierta. */
export function EncounterEntry({ record, patientId }: { record: ClinicalRecord; patientId: string }) {
  const { organization, membership } = useOrganization()
  const tz = organization.timezone
  const mine = record.openEncounters.find((e) => e.professionalId === membership.professionalId)
  const others = record.openEncounters.filter((e) => e !== mine)
  return (
    <>
      {others.map((e) => (
        <Text key={e.id} c="dimmed">
          {e.professionalName} tiene una consulta sin cerrar del {formatHistoryInstant(e.occurredAt, tz).toLowerCase()}.
        </Text>
      ))}
      {mine ? (
        <Alert color="info" title="Consulta sin cerrar">
          <Text size="sm" mb="sm">
            {formatHistoryInstant(mine.occurredAt, tz)}. Guardada a las {localTimeOf(mine.savedAt, tz)}.
          </Text>
          <Button component={Link} to={`consulta/${mine.id}`}>
            Seguir con la consulta
          </Button>
        </Alert>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
          <StartEncounterButton patientId={patientId} />
        </div>
      )}
    </>
  )
}
