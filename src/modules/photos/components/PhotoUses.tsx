import { Alert, Button, Modal, Text } from '@mantine/core'
import { useState } from 'react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { IS_DEMO } from '@/core/mode'
import { today } from '@/core/time'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { permissionFor } from '../domain/consent'
import { STATE_LABELS, USE_LABELS } from '../domain/labels'
import { useCopyPhoto, useCopyUrl } from '../service'
import { IMAGE_USES, type ImageUse, type Photo, type PhotoCopy, type PhotoRecord } from '../types'
import classes from './photos.module.css'

/** Salidas de una foto. La pantalla muestra el permiso; la API lo vuelve a comprobar al entregar la copia. */
export function PhotoUses({ photo, record }: { photo: Photo; record: PhotoRecord }) {
  const { organization } = useOrganization()
  const copy = useCopyPhoto(photo.patientId)
  const [delivered, setDelivered] = useState<PhotoCopy | null>(null)
  const [attempt, setAttempt] = useState<{ use: ImageUse; key: string } | null>(null)

  const request = (use: ImageUse) => {
    // Reintentar la misma salida repite la clave: queda una sola constancia.
    const next = attempt?.use === use && copy.isError ? attempt : { use, key: newId() }
    setAttempt(next)
    copy.mutate({ photoId: photo.id, use, idempotencyKey: next.key }, { onSuccess: setDelivered })
  }

  return (
    <section className={clinical.block}>
      <h2>Usar fuera de la historia</h2>
      <Text size="sm" c="dimmed" mb="sm">
        Solo si la paciente autorizó ese uso para esta foto.
      </Text>
      {IMAGE_USES.map((use) => {
        const state = permissionFor(record.decisions, photo, use, today(organization.timezone))
        return (
          <div key={use} className={classes.use} role="group" aria-label={USE_LABELS[use]}>
            <div>
              {USE_LABELS[use]}
              <div className={`${clinical.muted} ${classes.state}`}>{STATE_LABELS[state]}</div>
            </div>
            {state === 'granted' ? (
              <Button variant="light" loading={copy.isPending && attempt?.use === use} onClick={() => request(use)}>
                {use === 'show_to_patients' ? 'Mostrar' : 'Preparar copia'}
              </Button>
            ) : (
              <Text size="sm">No disponible</Text>
            )}
          </div>
        )
      })}
      {copy.error && (
        <Alert color="danger" role="alert" title="No se entregó la copia" mt="sm">
          {isApiError(copy.error, 'network') ? 'Se cortó la conexión. Probá de nuevo.' : isApiError(copy.error) ? copy.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <Button component={Link} to={`/o/${organization.slug}/pacientes/${photo.patientId}/fotos?ver=autorizaciones`} variant="default" mt="sm">
        Ver autorizaciones
      </Button>
      <Modal
        opened={delivered !== null}
        onClose={() => setDelivered(null)}
        // Nunca nombra a la paciente: esta pantalla puede verla otra persona.
        title={delivered?.use === 'show_to_patients' ? 'Resultado' : 'Copia lista'}
        fullScreen={delivered?.use === 'show_to_patients'}
        size="md"
        centered
        closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }}
      >
        {delivered && <DeliveredCopy copy={delivered} />}
      </Modal>
    </section>
  )
}

function DeliveredCopy({ copy }: { copy: PhotoCopy }) {
  const { url, error } = useCopyUrl(copy)
  if (error) return <Text role="alert">{isApiError(error) ? error.message : 'No se pudo abrir la copia.'}</Text>
  return (
    <>
      <span className={classes.frame} style={{ maxWidth: 'min(100%, 60dvh)', margin: '0 auto' }}>
        {url && <img src={url} alt="Resultado del tratamiento" />}
      </span>
      {copy.use !== 'show_to_patients' && (
        <>
          <Text my="md">
            Es una copia sin editar para «{USE_LABELS[copy.use]}». Quedó registrada con tu nombre. Revisá si la imagen permite reconocer a la paciente.
          </Text>
          {/* El nombre del archivo no identifica a la paciente. */}
          <Button component="a" href={url} download={`copia-${copy.id.slice(0, 8)}.${IS_DEMO ? 'svg' : 'jpg'}`} disabled={!url} fullWidth>
            Descargar copia
          </Button>
        </>
      )}
    </>
  )
}
