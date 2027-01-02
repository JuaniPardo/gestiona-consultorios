import { Alert, Button, Text } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { addDays, isLocalDate, today } from '@/core/time'
import { SheetFooter } from '@/shared/Sheet'
import { useFollowUpAction } from '../service'
import type { FollowUpView } from '../types'
import { ReviewDate } from './ReviewDate'

/** Se cayó el turno de algo acordado: preguntar si se retoma. Sin respuesta, sigue en Pendientes. */
export function RetakeFollowUp({ followUp, onDone }: { followUp: FollowUpView; onDone: () => void }) {
  const { organization } = useOrganization()
  const base = today(organization.timezone)
  const act = useFollowUpAction()
  const [reviewOn, setReviewOn] = useState(addDays(base, 7))
  const { id, patientId, version } = followUp
  return (
    <>
      <Text fw={600}>Este turno venía de un seguimiento. ¿Lo retomamos?</Text>
      {followUp.reason && <Text c="dimmed">{followUp.reason}</Text>}
      <ReviewDate value={reviewOn} onChange={setReviewOn} />
      {act.error && (
        <Alert color="danger" role="alert">
          {isApiError(act.error) ? act.error.message : 'No se pudo guardar. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button
          size="lg"
          disabled={!isLocalDate(reviewOn)}
          loading={act.isPending}
          onClick={() => act.mutate({ id, patientId, action: { action: 'reschedule', version, reviewOn } }, { onSuccess: onDone })}
        >
          Retomar seguimiento
        </Button>
        <Button
          variant="subtle"
          disabled={act.isPending}
          onClick={() => act.mutate({ id, patientId, action: { action: 'resolve', version } }, { onSuccess: onDone })}
        >
          No hace falta
        </Button>
      </SheetFooter>
    </>
  )
}
