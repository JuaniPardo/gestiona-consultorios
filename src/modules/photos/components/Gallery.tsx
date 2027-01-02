import { Button, Text } from '@mantine/core'
import { Camera } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { formatElapsed, formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { Chip, ChipGroup } from '@/shared/Chip'
import { EmptyState, LoadingState } from '@/shared/states'
import { photoLabel, VIEW_LABELS, visitTitle, ZONE_LABELS } from '../domain/labels'
import { PHOTO_ZONES, type PhotoRecord, type PhotoVisit, type PhotoZone } from '../types'
import { CaptureSheet } from './CaptureSheet'
import { PhotoImage } from './PhotoImage'
import classes from './photos.module.css'

export function Gallery({ patientId, record, refreshing }: { patientId: string; record: PhotoRecord; refreshing: boolean }) {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const [params, setParams] = useSearchParams()
  const [zone, setZone] = useState<PhotoZone | null>(null)
  const [capturing, setCapturing] = useState<PhotoVisit | null>(null)

  const visitId = params.get('visita')
  const onlyVisit = record.visits.find((v) => v.id === visitId)
  const visits = onlyVisit ? [onlyVisit] : record.visits
  const zones = PHOTO_ZONES.filter((z) => record.photos.some((p) => p.zone === z))

  // Nunca mostrar las demás visitas en lugar de la pedida: las fotos irían a la equivocada.
  if (visitId && !onlyVisit) {
    return refreshing ? (
      <LoadingState label="Abriendo la visita" />
    ) : (
      <EmptyState title="No encontramos esa visita" action={<Button onClick={() => setParams({}, { replace: true })}>Ver todas las visitas</Button>}>
        Puede que la consulta se haya descartado.
      </EmptyState>
    )
  }
  if (!visits.length) {
    return <Text c="dimmed">Las fotos se guardan dentro de una visita. Todavía no hay visitas registradas.</Text>
  }
  return (
    <>
      {onlyVisit ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {onlyVisit.open && (
            <Button component={Link} to={`/o/${organization.slug}/pacientes/${patientId}/consulta/${onlyVisit.id}`}>
              Volver a la consulta
            </Button>
          )}
          <Button variant="default" onClick={() => setParams({}, { replace: true })}>
            Ver las fotos de todas las visitas
          </Button>
        </div>
      ) : (
        zones.length > 1 && (
          <ChipGroup label="Filtrar por zona">
            <Chip selected={!zone} onClick={() => setZone(null)}>
              Todas
            </Chip>
            {zones.map((z) => (
              <Chip key={z} selected={zone === z} onClick={() => setZone(z)}>
                {ZONE_LABELS[z]}
              </Chip>
            ))}
          </ChipGroup>
        )
      )}

      {visits.map((visit) => {
        const ofVisit = record.photos.filter((p) => p.encounterId === visit.id)
        const shown = zone && !onlyVisit ? ofVisit.filter((p) => p.zone === zone) : ofVisit
        // Al filtrar por zona, una visita sin esa zona no aporta nada.
        if (zone && !onlyVisit && !shown.length) return null
        return (
          <section key={visit.id} className={classes.visit} aria-label={`Visita: ${visitTitle(visit)}`}>
            <div className={classes.visitHeader}>
              <div>
                <h2>{visitTitle(visit)}</h2>
                <span className={clinical.muted}>
                  {formatHistoryInstant(visit.occurredAt, tz)}, {formatElapsed(visit.occurredAt, tz)}
                  {visit.open && '. Consulta sin cerrar'}
                </span>
              </div>
              {can('clinical_photos.write') && (
                <Button variant="light" leftSection={<Camera size={18} aria-hidden />} onClick={() => setCapturing(visit)}>
                  Tomar fotos
                </Button>
              )}
            </div>
            {shown.length ? (
              <ul className={classes.grid}>
                {shown.map((photo) => (
                  <li key={photo.id}>
                    <Link to={`/o/${organization.slug}/pacientes/${patientId}/fotos/${photo.id}`} className={classes.tile}>
                      <PhotoImage photo={photo} size="thumbnail" decorative />
                      <span>
                        <strong>{ZONE_LABELS[photo.zone]}</strong>
                        {VIEW_LABELS[photo.view]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Text c="dimmed">Sin fotos en esta visita.</Text>
            )}
          </section>
        )
      })}

      {record.voidedPhotos.length > 0 && (
        <section className={classes.visit}>
          <h2 style={{ fontFamily: 'inherit', fontSize: 17, margin: 0 }}>Fotos anuladas</h2>
          <ul className={clinical.list}>
            {record.voidedPhotos.map((photo) => (
              <li key={photo.id} style={{ padding: '8px 0' }}>
                <strong>{photoLabel(photo)}</strong>
                <div>Motivo: {photo.voided.reason}</div>
                <div className={clinical.muted}>
                  La anuló {photo.voided.authorName}, {formatHistoryInstant(photo.voided.at, tz).toLowerCase()}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <CaptureSheet patientId={patientId} visit={capturing} record={record} onClose={() => setCapturing(null)} />
    </>
  )
}
