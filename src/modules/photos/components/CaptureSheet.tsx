import { Alert, Button, Text } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { ExternalLink, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { renderSVG } from 'uqr'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { IS_DEMO } from '@/core/mode'
import { localTimeOf } from '@/core/time'
import { Facts } from '@/modules/clinical/components/Facts'
import { formatElapsed, formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { usePatient } from '@/modules/patients/service'
import { patientName } from '@/modules/patients/types'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { photoLabel, visitTitle } from '../domain/labels'
import { useCreateCaptureLink, usePhotoRecord } from '../service'
import type { CaptureLink, PhotoRecord, PhotoVisit } from '../types'
import classes from './photos.module.css'

interface CaptureSheetProps {
  patientId: string
  /** Visita a la que se van a sumar las fotos. Sin visita, cerrado. */
  visit: PhotoVisit | null
  record: PhotoRecord
  onClose: () => void
}

export function CaptureSheet({ visit, onClose, ...props }: CaptureSheetProps) {
  return (
    <Sheet opened={visit !== null} onClose={onClose} title="Tomar fotos desde el celular">
      {visit && <CaptureLinkPanel key={visit.id} visit={visit} onClose={onClose} {...props} />}
    </Sheet>
  )
}

function CaptureLinkPanel({ patientId, visit, record, onClose }: CaptureSheetProps & { visit: PhotoVisit }) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const navigate = useNavigate()
  const wide = useMediaQuery('(min-width: 62em)', undefined, { getInitialValueInEffect: false })
  const { data: patient } = usePatient(patientId)
  const create = useCreateCaptureLink(patientId)
  const idempotencyKey = useRef(newId())
  const [link, setLink] = useState<CaptureLink | null>(null)
  const [before] = useState(() => new Set(record.photos.map((p) => p.id)))
  // Mientras está abierto, muestra lo que va llegando desde la otra pantalla.
  const { data: live = record } = usePhotoRecord(patientId, { live: link !== null })
  const received = live.photos.filter((p) => p.encounterId === visit.id && !before.has(p.id))
  const status = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (link) status.current?.focus()
  }, [link])

  const pathOf = (id: string) => `/o/${organization.slug}/captura/${id}`
  const start = () =>
    create.mutate({ encounterId: visit.id, idempotencyKey: idempotencyKey.current }, {
      // Desde el mismo iPhone no hace falta pasar a otra pantalla.
      onSuccess: (created) => (wide ? setLink(created) : void navigate(pathOf(created.id))),
    })

  return (
    <>
      <Facts
        items={[
          ['Paciente', patient && patientName(patient)],
          ['Visita', `${visitTitle(visit)}. ${formatHistoryInstant(visit.occurredAt, tz)}, ${formatElapsed(visit.occurredAt, tz)}`],
        ]}
      />
      {link ? (
        <div ref={status} tabIndex={-1} style={{ outline: 'none' }}>
          <Alert color="info" icon={<Smartphone aria-hidden />} title={`Vinculación lista hasta las ${localTimeOf(link.expiresAt, tz)}`}>
            {IS_DEMO
              ? 'En la demo, el celular se simula en otra pestaña de este mismo equipo. Abrila, tomá las fotos y volvé acá para ver cómo llegan.'
              : 'Apuntá la cámara de tu celular a este código. Si te pide ingresar, usá tu misma cuenta: el código solo no alcanza para ver nada.'}
          </Alert>
          {!IS_DEMO && (
            <img
              className={classes.qr} alt="Código para abrir la cámara en el celular"
              src={`data:image/svg+xml,${encodeURIComponent(renderSVG(window.location.origin + pathOf(link.id), { border: 2 }))}`}
            />
          )}
          <Text mt="md" role="status" fw={600}>
            {received.length === 0 ? 'Esperando fotos…' : received.length === 1 ? 'Llegó 1 foto' : `Llegaron ${received.length} fotos`}
          </Text>
          {received.map((photo) => (
            <Text key={photo.id}>{photoLabel(photo)}</Text>
          ))}
        </div>
      ) : (
        <Text>Las fotos se van a guardar en esta visita. En el celular vas a confirmar la paciente antes de empezar.</Text>
      )}
      {create.error && (
        <Alert color="danger" role="alert" title="No se pudo preparar el celular">
          {isApiError(create.error) && create.error.code !== 'network' ? create.error.message : 'Se cortó la conexión. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        {link ? (
          <>
            <Button component={Link} to={pathOf(link.id)} target="_blank" size="lg" rightSection={<ExternalLink size={18} aria-hidden />}>
              {IS_DEMO ? 'Abrir pantalla del celular' : 'Abrir en este equipo'}
            </Button>
            <Button variant="subtle" onClick={onClose}>
              Listo
            </Button>
          </>
        ) : (
          <Button size="lg" loading={create.isPending} onClick={start}>
            {create.error ? 'Reintentar' : wide ? 'Vincular el celular' : 'Empezar'}
          </Button>
        )}
      </SheetFooter>
    </>
  )
}
