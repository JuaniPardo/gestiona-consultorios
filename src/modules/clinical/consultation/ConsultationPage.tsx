import { ActionIcon, Alert, Button, Group, Modal, Tabs, Text, Title } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { ArrowLeft, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { localTimeOf } from '@/core/time'
import { usePatient } from '@/modules/patients/service'
import { patientName, type Patient } from '@/modules/patients/types'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { Alerts } from '../components/Alerts'
import recordClasses from '../components/clinical.module.css'
import { PlanPanel } from '../components/PlanPanel'
import { RecordSummary } from '../components/RecordSummary'
import { Timeline } from '../components/Timeline'
import { checkContent } from '../domain/encounter'
import { formatHistoryInstant } from '../domain/labels'
import { clinicalApi, useClinicalRecord, useCloseEncounter, useDiscardEncounter, useLeaveEncounter } from '../service'
import type { ClinicalRecord, EncounterDraft, EncounterDraftContent, EncounterDraftView } from '../types'
import { Autosaver, type SaveState } from './autosave'
import { EncounterPhotos } from '@/modules/photos/components/EncounterPhotos'
import { CloseSheet } from './CloseSheet'
import classes from './consultation.module.css'
import { EncounterFields } from './EncounterFields'

/** Consulta abierta. La historia queda a la vista mientras se escribe. */
export function ConsultationPage() {
  const { patientId = '', encounterId = '' } = useParams()
  const { organization, membership, can } = useOrganization()
  const allowed = can('clinical_records.write')
  const { data: patient, error: patientError, refetch: refetchPatient } = usePatient(patientId)
  const { data: record, error, refetch, isFetchedAfterMount } = useClinicalRecord(patientId, { refetchOnMount: 'always' })
  // Lo que se escribió al entrar. Después manda la pantalla, no cada relectura de la ficha.
  const [initial, setInitial] = useState<EncounterDraftView | null>(null)
  const open = record?.openEncounters.find((e) => e.id === encounterId && e.professionalId === membership.professionalId)
  if (isFetchedAfterMount && open && initial?.id !== encounterId) setInitial(open)

  if (!allowed) return <NoAccessState />
  const failure = error ?? patientError
  // Un corte al releer la ficha no saca de la pantalla lo que se está escribiendo.
  if (failure && (!initial || isApiError(failure, 'permission_denied'))) {
    return <ErrorState error={failure} onRetry={() => void Promise.all([refetch(), refetchPatient()])} />
  }
  if (!record || !patient || (!initial && !isFetchedAfterMount)) return <LoadingState label="Abriendo la consulta" />
  if (!initial || initial.id !== encounterId) {
    const toRecord = <Button component={Link} to={`/o/${organization.slug}/pacientes/${patientId}`}>Ver la ficha</Button>
    return <EmptyState title="Esta consulta ya no está abierta" action={toRecord}>Se cerró o se descartó.</EmptyState>
  }
  return <Consultation key={initial.id} initial={initial} patient={patient} record={record} />
}

const STATUS: Record<Exclude<SaveState, 'saved' | 'conflict'>, string> = {
  pending: 'Guardando…',
  saving: 'Guardando…',
  error: 'Todavía no se guardó. Se reintenta solo.',
}

function Consultation({ initial, patient, record }: { initial: EncounterDraftView; patient: Patient; record: ClinicalRecord }) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const navigate = useNavigate()
  const wide = useMediaQuery('(min-width: 62em)', undefined, { getInitialValueInEffect: false })
  const recordPath = `/o/${organization.slug}/pacientes/${patient.id}`

  const [content, setContent] = useState(initial.content)
  const latest = useRef(initial.content)
  const [state, setState] = useState<SaveState>('saved')
  const [savedAt, setSavedAt] = useState(initial.savedAt)
  const [saver] = useState(
    () =>
      new Autosaver<EncounterDraftContent>({
        version: initial.version,
        onState: setState,
        save: async (version, next) => {
          const saved = await clinicalApi.saveDraft(organization.id, patient.id, initial.id, { version, content: next })
          setSavedAt(saved.savedAt)
          return saved
        },
      }),
  )
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [closing, setClosing] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [checking, setChecking] = useState(false)
  const [showAside, setShowAside] = useState(true)
  const close = useCloseEncounter(patient.id)
  const discard = useDiscardEncounter(patient.id)

  const leave = useLeaveEncounter(patient.id)
  const onLeave = useRef(leave)
  useEffect(() => {
    onLeave.current = leave
  })
  useEffect(() => {
    // iOS puede cerrar la página apenas queda en segundo plano.
    const onHide = () => document.visibilityState === 'hidden' && void saver.flush()
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!saver.hasUnsaved) return
      void saver.flush()
      event.preventDefault()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onUnload)
      onLeave.current(saver.flush())
    }
  }, [saver])

  const change = (update: (current: EncounterDraftContent) => EncounterDraftContent) => {
    latest.current = update(latest.current)
    setContent(latest.current)
    setProblems({})
    saver.change(latest.current)
  }

  const page = useRef<HTMLDivElement>(null)
  const startClosing = async () => {
    const found = checkContent(latest.current).problems
    if (found) {
      setProblems(found)
      requestAnimationFrame(() => {
        const first = page.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-error]')
        first?.scrollIntoView({ block: 'center' })
        first?.focus({ preventScroll: true })
      })
      return
    }
    setChecking(true)
    const saved = await saver.flush()
    setChecking(false)
    if (saved) setClosing(true)
  }

  const steps = record.planRevisions.at(-1)?.steps ?? []
  const previous = record.encounters.find((e) => e.procedures.length)

  const form = (
    <div className={classes.writing} ref={page}>
      <EncounterFields value={content} onChange={change} problems={problems} previous={previous} />
      <div>
        <EncounterPhotos patientId={patient.id} encounterId={initial.id} />
      </div>
      {Object.keys(problems).length > 0 && (
        <Text c="danger" role="alert">
          Falta completar lo marcado para cerrar. Lo escrito ya está guardado como borrador.
        </Text>
      )}
      <div className={classes.actions}>
        <Button size="lg" loading={checking} disabled={state === 'conflict'} onClick={() => void startClosing()}>
          Cerrar consulta
        </Button>
        <Button variant="subtle" color="danger" onClick={() => setDiscarding(true)}>
          Descartar
        </Button>
      </div>
    </div>
  )
  const history = (
    <>
      <RecordSummary record={record} patient={patient} />
      <PlanPanel record={record} patientId={patient.id} encounterId={initial.id} />
      <Timeline record={record} patientId={patient.id} openLatest={false} />
    </>
  )

  return (
    <>
      <header className={recordClasses.header}>
        <ActionIcon aria-label="Volver a la ficha" onClick={() => void navigate(recordPath)}>
          <ArrowLeft size={22} />
        </ActionIcon>
        <div className={recordClasses.identity}>
          <Title order={1}>{patientName(patient)}</Title>
          <p>
            Consulta del {formatHistoryInstant(initial.occurredAt, tz).toLowerCase()}, {localTimeOf(initial.occurredAt, tz)}
            {!initial.appointmentId && '. Sin turno'}
          </p>
        </div>
        {wide && (
          <Button
            variant="subtle"
            aria-expanded={showAside}
            leftSection={showAside ? <PanelRightClose size={20} aria-hidden /> : <PanelRightOpen size={20} aria-hidden />}
            onClick={() => setShowAside((v) => !v)}
          >
            {showAside ? 'Ocultar historia' : 'Ver historia'}
          </Button>
        )}
      </header>

      <div className={recordClasses.stack}>
        <Alerts alerts={record.alerts} patientId={patient.id} />
        {state === 'conflict' ? (
          <Conflict
            onMine={async () => {
              const current = await currentDraft(organization.id, patient.id, initial.id)
              if (current) await saver.keepMine(current.version)
              else void navigate(recordPath)
            }}
            onTheirs={async () => {
              const current = await currentDraft(organization.id, patient.id, initial.id)
              if (!current) return void navigate(recordPath)
              latest.current = current.content
              setContent(current.content)
              saver.change(current.content)
              await saver.keepMine(current.version)
            }}
          />
        ) : (
          <div className={classes.status} data-state={state} role="status">
            {state === 'saved' ? `Borrador de ${initial.professionalName}, guardado a las ${localTimeOf(savedAt, tz)}` : STATUS[state]}
            {state === 'error' && (
              <Button variant="default" size="compact-md" onClick={() => void saver.flush()}>
                Guardar ahora
              </Button>
            )}
          </div>
        )}

        {wide ? (
          <div className={classes.columns} data-aside={showAside || undefined}>
            {form}
            {showAside && <aside className={classes.aside} aria-label="Historia">{history}</aside>}
          </div>
        ) : (
          <Tabs defaultValue="consulta">
            <Tabs.List grow mb="md">
              <Tabs.Tab value="consulta" h={44}>Consulta</Tabs.Tab>
              <Tabs.Tab value="historia" h={44}>Historia</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="consulta">{form}</Tabs.Panel>
            <Tabs.Panel value="historia">
              <div className={recordClasses.stack}>{history}</div>
            </Tabs.Panel>
          </Tabs>
        )}
      </div>

      <CloseSheet
        opened={closing}
        onClose={() => setClosing(false)}
        encounter={initial}
        hasProcedures={content.procedures.length > 0}
        pendingSteps={steps.filter((s) => s.status !== 'done')}
        followUps={record.followUps}
        error={close.error}
        isPending={close.isPending}
        onEdit={() => close.error && close.reset()}
        onSubmit={(input) =>
          close.mutate({ id: initial.id, body: { ...input, version: saver.currentVersion } }, {
            onSuccess: () => {
              saver.stop()
              notifications.show({ color: 'success', title: 'Consulta cerrada', message: CLOSED[input.outcome.type] })
              void navigate(recordPath, { replace: true })
            },
          })
        }
      />

      <Modal opened={discarding} onClose={() => setDiscarding(false)} title="¿Descartar esta consulta?" centered>
        <Text mb="md">Se borra lo que escribiste en ella. El plan y el turno quedan como están.</Text>
        {discard.error && (
          <Alert color="danger" role="alert" mb="md">
            {isApiError(discard.error) ? discard.error.message : 'No se pudo descartar. Probá de nuevo.'}
          </Alert>
        )}
        <Group>
          <Button
            color="danger"
            loading={discard.isPending}
            onClick={() =>
              discard.mutate(initial.id, {
                onSuccess: () => {
                  saver.stop()
                  void navigate(recordPath, { replace: true })
                },
              })
            }
          >
            Descartar consulta
          </Button>
          <Button variant="default" onClick={() => setDiscarding(false)}>
            Seguir escribiendo
          </Button>
        </Group>
      </Modal>
    </>
  )
}

const CLOSED = {
  scheduled: 'El próximo turno quedó agendado.',
  follow_up: 'El seguimiento quedó en Pendientes.',
  on_demand: 'Quedó registrada como atención a demanda.',
}

const currentDraft = async (orgId: string, patientId: string, id: string): Promise<EncounterDraft | undefined> =>
  (await clinicalApi.record(orgId, patientId)).openEncounters.find((e) => e.id === id)

/** La misma consulta se escribió en otra ventana: decide la persona, no el último guardado. */
function Conflict({ onMine, onTheirs }: { onMine: () => Promise<void>; onTheirs: () => Promise<void> }) {
  const [failed, setFailed] = useState(false)
  const run = (action: () => Promise<void>) => () => {
    setFailed(false)
    action().catch(() => setFailed(true))
  }
  return (
    <Alert color="warning" role="alert" title="Esta consulta se modificó en otra ventana">
      <Text size="sm" mb="sm">
        Elegí con cuál seguir. La otra se pierde.{failed && ' No pudimos consultarla, probá de nuevo.'}
      </Text>
      <Group>
        <Button onClick={run(onMine)}>Seguir con lo que veo acá</Button>
        <Button variant="default" onClick={run(onTheirs)}>
          Traer la otra
        </Button>
      </Group>
    </Alert>
  )
}
