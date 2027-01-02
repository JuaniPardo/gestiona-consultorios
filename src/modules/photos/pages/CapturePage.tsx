import { Alert, Button, FileButton, NativeSelect, Progress, Text, Title } from '@mantine/core'
import { Camera, Check, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { IS_DEMO } from '@/core/mode'
import { localDateOf, today } from '@/core/time'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { Facts } from '@/modules/clinical/components/Facts'
import { formatElapsed, formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { useNow } from '@/shared/useNow'
import { DemoNotice } from '../components/DemoNotice'
import classes from '../components/photos.module.css'
import { CAPTURE_LOOK, paletteOf, renderIllustration } from '../domain/illustration'
import { photoLabel, VIEW_LABELS, visitTitle, ZONE_LABELS } from '../domain/labels'
import { useCaptureSession, useConfirmCapture, useObjectUrl, useUploadPhoto } from '../service'
import { PHOTO_VIEWS, PHOTO_ZONES, type CaptureBlockedDetails, type CaptureSession, type PhotoView, type PhotoZone } from '../types'

/** Pantalla del celular durante la captura. Ligada a una sola paciente y una sola visita. */
export function CapturePage() {
  const { linkId = '' } = useParams()
  const { can } = useOrganization()
  if (!can('clinical_photos.write')) return <NoAccessState />
  return <Capture key={linkId} linkId={linkId} />
}

function Capture({ linkId }: { linkId: string }) {
  const { organization } = useOrganization()
  const { data: session, error, refetch } = useCaptureSession(linkId)
  const now = useNow()
  // Confirmar vale para quien tiene el celular en la mano: abrir el enlace de nuevo vuelve a preguntar.
  const [step, setStep] = useState<'first' | 'shooting' | 'again'>('first')

  if (isApiError(error, 'not_found')) {
    return <EmptyState title="No encontramos esa vinculación">Volvé a abrir «Tomar fotos» desde la visita.</EmptyState>
  }
  if (error && !session) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (isApiError(error, 'permission_denied')) return <NoAccessState />
  if (!session) return <LoadingState label={IS_DEMO ? 'Abriendo la cámara simulada' : 'Abriendo la visita'} />

  const { link } = session
  if (link.replacedBy) {
    return (
      <EmptyState
        title="Se abrió otra visita después de esta"
        action={<Button component={Link} to={`/o/${organization.slug}/captura/${link.replacedBy}`} replace>Ver la visita vinculada ahora</Button>}
      >
        Para no mezclar pacientes, esta pantalla dejó de recibir fotos. Lo que ya se guardó sigue en su visita.
      </EmptyState>
    )
  }
  const expired = step === 'again' || Date.parse(link.expiresAt) <= Date.parse(now)
  return (
    <div className={classes.capture}>
      <DemoNotice compact />
      {/* La cámara queda montada al caducar: la toma sin guardar no se pierde. */}
      {step !== 'first' && (
        <div style={{ display: expired ? 'none' : 'contents' }}>
          <Shooting session={session} onExpired={() => setStep('again')} />
        </div>
      )}
      {(step === 'first' || expired) && <Confirm session={session} expired={expired} onConfirmed={() => setStep('shooting')} />}
    </div>
  )
}

function Confirm({ session, expired, onConfirmed }: { session: CaptureSession; expired: boolean; onConfirmed: () => void }) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const { visit, patientName, link } = session
  const confirm = useConfirmCapture(link.id)
  const past = localDateOf(visit.occurredAt, tz) !== today(tz)
  return (
    <>
      <Title order={1} size="h2">¿Es la paciente que tenés enfrente?</Title>
      {expired && <Text role="status">La vinculación caducó. Confirmá de nuevo para seguir.</Text>}
      <div className={clinical.surface}>
        <Facts
          items={[
            ['Paciente', <strong key="n">{patientName}</strong>],
            ['Visita', visitTitle(visit)],
            ['Fecha', `${formatHistoryInstant(visit.occurredAt, tz)}, ${formatElapsed(visit.occurredAt, tz)}`],
          ]}
        />
      </div>
      {past && <Alert color="warning">Esta visita no es de hoy. Las fotos van a quedar en la visita de esa fecha.</Alert>}
      {confirm.error && (
        <Alert color="danger" role="alert">
          {isApiError(confirm.error) && confirm.error.code !== 'network' ? confirm.error.message : 'Se cortó la conexión. Probá de nuevo.'}
        </Alert>
      )}
      <Button size="lg" loading={confirm.isPending} onClick={() => confirm.mutate(undefined, { onSuccess: onConfirmed })}>
        Sí, es {patientName}
      </Button>
      <Button component={Link} to={`/o/${organization.slug}/agenda`} variant="subtle">
        No, salir
      </Button>
    </>
  )
}

const randomVariant = () => Math.floor(Math.random() * 1000)

function Shooting({ session, onExpired }: { session: CaptureSession; onExpired: () => void }) {
  const { organization } = useOrganization()
  const { link, patientName, visit, photos } = session
  const upload = useUploadPhoto(link.id)
  const [zone, setZone] = useState<PhotoZone>('full_face')
  const [view, setView] = useState<PhotoView>('front')
  const [shot, setShot] = useState<{ variant: number; file?: File; key: string } | null>(null)
  const [saved, setSaved] = useState('')
  const [liveVariant] = useState(randomVariant)

  // Sin respuesta puede haberse guardado: repetir la toma dejaría dos.
  const uncertain = isApiError(upload.error, 'network')
  const preview = useObjectUrl(shot?.file)
  const image = IS_DEMO
    ? `data:image/svg+xml,${encodeURIComponent(renderIllustration({ zone, view, ...CAPTURE_LOOK, palette: paletteOf(link.patientId), variant: shot?.variant ?? liveVariant }))}`
    : preview

  const take = (file?: File) => {
    upload.reset()
    setSaved('')
    setShot({ variant: randomVariant(), file, key: newId() })
  }
  const save = () => {
    if (!shot) return
    upload.mutate(
      {
        input: {
          patientId: link.patientId, encounterId: link.encounterId, zone, view,
          ...(shot.file ? { file: shot.file } : { variant: shot.variant }),
        },
        idempotencyKey: shot.key,
      },
      {
        onSuccess: (photo) => {
          setSaved(photoLabel(photo))
          setShot(null)
        },
        onError: (error) => {
          const details = isApiError(error, 'validation') ? (error.details as CaptureBlockedDetails | undefined) : undefined
          if (details?.reason === 'link_expired') onExpired()
        },
      },
    )
  }

  return (
    <>
      <div>
        <Title order={1} size="h2">{patientName}</Title>
        <Text c="dimmed">{visitTitle(visit)}, {formatHistoryInstant(visit.occurredAt, organization.timezone).toLowerCase()}</Text>
      </div>
      <div className={classes.actions}>
        <NativeSelect
          label="Zona" value={zone} disabled={shot !== null}
          onChange={(e) => setZone(e.currentTarget.value as PhotoZone)}
          data={PHOTO_ZONES.map((value) => ({ value, label: ZONE_LABELS[value] }))}
        />
        <NativeSelect
          label="Vista" value={view} disabled={shot !== null}
          onChange={(e) => setView(e.currentTarget.value as PhotoView)}
          data={PHOTO_VIEWS.map((value) => ({ value, label: VIEW_LABELS[value] }))}
        />
      </div>
      {image && (
        <div className={classes.viewfinder} data-live={shot ? undefined : true}>
          <span className={classes.frame}>
            <img src={image} alt={shot ? `Toma sin guardar: ${photoLabel({ zone, view })}` : 'Cámara simulada'} />
          </span>
        </div>
      )}

      {upload.isPending && (
        <div role="status">
          <Text mb="xs">Enviando…</Text>
          <Progress value={100} animated aria-label="Enviando la foto" />
        </div>
      )}
      {upload.error && !upload.isPending && (
        <Alert color={uncertain ? 'warning' : 'danger'} role="alert" title={uncertain ? 'No sabemos si llegó' : 'La foto no se guardó'}>
          {uncertain
            ? 'Se cortó la conexión. Tocá «Reintentar»: si ya había llegado, no se va a duplicar.'
            : isApiError(upload.error) ? upload.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      {saved && (
        <Text role="status" fw={600}>
          <Check size={18} aria-hidden style={{ verticalAlign: '-3px' }} /> Guardada en la visita: {saved}
        </Text>
      )}

      {shot ? (
        <div className={classes.actions}>
          <Button
            size="lg" variant="default" disabled={upload.isPending || uncertain} leftSection={<RotateCcw size={18} aria-hidden />}
            onClick={() => {
              upload.reset()
              setShot(null)
            }}
          >
            Repetir
          </Button>
          <Button size="lg" loading={upload.isPending} onClick={save}>
            {upload.error ? 'Reintentar' : 'Guardar'}
          </Button>
        </div>
      ) : IS_DEMO ? (
        <Button size="lg" leftSection={<Camera size={20} aria-hidden />} onClick={() => take()}>
          Sacar foto
        </Button>
      ) : (
        // Abre la cámara del celular. Pedir JPG hace que el iPhone convierta su formato propio.
        <FileButton accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(file) => file && take(file)}>
          {(props) => (
            <Button {...props} size="lg" leftSection={<Camera size={20} aria-hidden />}>
              Sacar foto
            </Button>
          )}
        </FileButton>
      )}

      <Text c="dimmed">
        {photos.length === 0 ? 'Todavía no hay fotos en esta visita.' : photos.length === 1 ? '1 foto en esta visita.' : `${photos.length} fotos en esta visita.`}
      </Text>
      {!shot && (
        <Button component={Link} to={`/o/${organization.slug}/pacientes/${link.patientId}/fotos?visita=${link.encounterId}`} variant="subtle">
          Terminar y ver las fotos
        </Button>
      )}
    </>
  )
}
