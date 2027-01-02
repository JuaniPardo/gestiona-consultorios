import { NativeSelect, Text } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { toZoned } from '@/core/time'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { formatElapsed } from '@/modules/clinical/domain/labels'
import { Chip, ChipGroup } from '@/shared/Chip'
import { comparableSets } from '../domain/compare'
import { VIEW_LABELS, visitTitle, ZONE_LABELS } from '../domain/labels'
import { PHOTO_ZONES, type Photo, type PhotoRecord, type PhotoView, type PhotoZone } from '../types'
import { PhotoImage } from './PhotoImage'
import classes from './photos.module.css'

/** Dos fechas de la misma zona y la misma vista, lado a lado. */
export function Compare({ record }: { record: PhotoRecord }) {
  const sets = comparableSets(record.photos)
  const ready = sets.filter((s) => s.photos.length > 1)
  const [zone, setZone] = useState<PhotoZone>()
  const [view, setView] = useState<PhotoView>()

  if (!ready.length) {
    return <Text c="dimmed">Para comparar hacen falta dos fotos de la misma zona y la misma vista, de distintas fechas.</Text>
  }
  const zones = PHOTO_ZONES.filter((z) => ready.some((s) => s.zone === z))
  const currentZone = zone && zones.includes(zone) ? zone : zones[0]!
  const ofZone = ready.filter((s) => s.zone === currentZone)
  const current = ofZone.find((s) => s.view === view) ?? ofZone[0]!
  const single = sets.filter((s) => s.zone === currentZone && s.photos.length === 1)

  return (
    <>
      <div>
        <Text fw={600} mb="xs">Zona</Text>
        <ChipGroup label="Zona">
          {zones.map((z) => (
            <Chip key={z} selected={z === currentZone} onClick={() => setZone(z)}>
              {ZONE_LABELS[z]}
            </Chip>
          ))}
        </ChipGroup>
      </div>
      <div>
        <Text fw={600} mb="xs">Vista</Text>
        <ChipGroup label="Vista">
          {ofZone.map((s) => (
            <Chip key={s.view} selected={s === current} onClick={() => setView(s.view)}>
              {VIEW_LABELS[s.view]}
            </Chip>
          ))}
        </ChipGroup>
        {single.length > 0 && (
          <Text size="sm" c="dimmed" mt="sm">
            Con una sola fecha, sin comparación: {single.map((s) => VIEW_LABELS[s.view].toLowerCase()).join('; ')}.
          </Text>
        )}
      </div>
      {/* Otra zona o vista es otra comparación: se vuelve a la primera y la última fecha. */}
      <Pair key={`${current.zone}:${current.view}`} photos={current.photos} record={record} />
    </>
  )
}

function Pair({ photos, record }: { photos: Photo[]; record: PhotoRecord }) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const [ids, setIds] = useState([photos[0]!.id, photos.at(-1)!.id])
  const side = (index: 0 | 1, label: string) => {
    const photo = photos.find((p) => p.id === ids[index]) ?? photos[0]!
    const visit = record.visits.find((v) => v.id === photo.encounterId)
    return (
      <figure>
        <NativeSelect
          label={label}
          mb="sm"
          value={photo.id}
          onChange={(e) => {
            const { value } = e.currentTarget
            setIds((now) => (index === 0 ? [value, now[1]!] : [now[0]!, value]))
          }}
          data={photos.map((p) => ({
            value: p.id,
            // Corta, para que entre completa en el iPhone.
            label: toZoned(p.takenAt, tz).format('D MMM YYYY'),
            // La misma foto en los dos lados no compara nada.
            disabled: p.id === ids[index === 0 ? 1 : 0],
          }))}
        />
        <PhotoImage photo={photo} size="original" />
        <figcaption>
          <strong>{formatElapsed(photo.takenAt, tz)}</strong>
          <div className={clinical.muted}>Visita: {visit ? visitTitle(visit) : 'sin dato'}</div>
        </figcaption>
      </figure>
    )
  }
  return (
    <div className={classes.pair}>
      {side(0, 'Primera fecha')}
      {side(1, 'Segunda fecha')}
    </div>
  )
}
