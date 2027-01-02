import { Alert, Button, Tabs, Text, TextInput, Title } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { TriangleAlert } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { PhotosSummary } from '@/modules/photos/components/PhotosSummary'
import type { Patient } from '@/modules/patients/types'
import { Sheet } from '@/shared/Sheet'
import { ErrorState, LoadingState } from '@/shared/states'
import { accessGrantSchema } from '../schemas'
import { useClinicalRecord, useGrantAccess } from '../service'
import type { NoCareRelationshipDetails } from '../types'
import classes from './clinical.module.css'
import { InitialSummaryForm, type SummaryDraft } from './InitialSummaryForm'
import { PlanPanel } from './PlanPanel'
import { RecordSummary } from './RecordSummary'
import { Timeline } from './Timeline'

const TABS = ['resumen', 'cronologia', 'plan'] as const

export function ClinicalRecordView({ patient }: { patient: Patient }) {
  const patientId = patient.id
  const { can } = useOrganization()
  const wide = useMediaQuery('(min-width: 62em)', undefined, { getInitialValueInEffect: false })
  const [params, setParams] = useSearchParams()
  const [addingSummary, setAddingSummary] = useState(false)
  const [summaryDraft, setSummaryDraft] = useState<SummaryDraft | null>(null)
  const { data: record, error, refetch } = useClinicalRecord(patientId)

  // Ante cualquier error manda el error: no dejar a la vista una historia ya no autorizada.
  if (error) {
    const details = isApiError(error, 'permission_denied') ? (error.details as NoCareRelationshipDetails | undefined) : undefined
    if (details?.reason === 'no_care_relationship') return <RequestAccess patientId={patientId} />
    return <ErrorState error={error} onRetry={() => void refetch()} />
  }
  if (!record) return <LoadingState label="Abriendo la historia" />

  const tab = TABS.find((t) => t === params.get('ver')) ?? 'resumen'
  const setTab = (value: string | null) => setParams(value && value !== 'resumen' ? { ver: value } : {}, { replace: true })

  const plan = <PlanPanel record={record} patientId={patientId} />
  const timeline = (
    <Timeline
      record={record}
      // En la MacBook la última visita ya está desplegada arriba.
      openLatest={!wide}
      onAddSummary={can('clinical_records.write') ? () => setAddingSummary(true) : undefined}
    />
  )

  return (
    <div className={classes.stack}>
      {record.alerts.length > 0 && (
        <Alert color="warning" icon={<TriangleAlert aria-hidden />}>
          {record.alerts.map((alert) => (
            <div key={alert.id}>Alerta: {alert.text}</div>
          ))}
        </Alert>
      )}

      {wide ? (
        <div className={classes.columns}>
          <div className={classes.stack}>
            <RecordSummary record={record} patient={patient} />
            <PhotosSummary patientId={patientId} />
            {timeline}
          </div>
          {plan}
        </div>
      ) : (
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List grow mb="md">
            <Tabs.Tab value="resumen" h={44}>Resumen</Tabs.Tab>
            <Tabs.Tab value="cronologia" h={44}>Cronología</Tabs.Tab>
            <Tabs.Tab value="plan" h={44}>Plan</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="resumen">
            <div className={classes.stack}>
              <RecordSummary record={record} patient={patient} onOpenPlan={() => setTab('plan')} />
              <PhotosSummary patientId={patientId} />
            </div>
          </Tabs.Panel>
          <Tabs.Panel value="cronologia">{timeline}</Tabs.Panel>
          <Tabs.Panel value="plan">{plan}</Tabs.Panel>
        </Tabs>
      )}

      <Sheet opened={addingSummary} onClose={() => setAddingSummary(false)} title="Resumen anterior">
        <InitialSummaryForm patientId={patientId} draft={summaryDraft} onDraft={setSummaryDraft} onDone={() => setAddingSummary(false)} />
      </Sheet>
    </div>
  )
}

/** Sin turno ni visita previa, la médica puede habilitarse. Queda registrado con su motivo. */
function RequestAccess({ patientId }: { patientId: string }) {
  const [reason, setReason] = useState('')
  const [invalid, setInvalid] = useState('')
  const idempotencyKey = useRef(newId())
  const grant = useGrantAccess(patientId)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = accessGrantSchema.safeParse({ reason })
    if (!result.success) return setInvalid(result.error.issues[0]!.message)
    grant.mutate({ reason, idempotencyKey: idempotencyKey.current })
  }
  return (
    <form onSubmit={submit} noValidate className={classes.surface} style={{ maxWidth: 560 }}>
      <Title order={2} size="h3">
        Todavía no atendés a esta paciente
      </Title>
      <Text my="sm">No tiene turnos ni visitas con vos. Si la vas a atender, abrí su historia indicando el motivo. Queda registrado.</Text>
      <TextInput
        label="Motivo"
        placeholder="Por ejemplo, consulta sin turno"
        value={reason}
        onChange={(e) => {
          setReason(e.currentTarget.value)
          setInvalid('')
        }}
        error={invalid || (grant.error && (isApiError(grant.error) ? grant.error.message : 'No se pudo guardar. Probá de nuevo.'))}
        autoComplete="off"
      />
      <Button type="submit" mt="md" loading={grant.isPending}>
        Abrir historia
      </Button>
    </form>
  )
}
