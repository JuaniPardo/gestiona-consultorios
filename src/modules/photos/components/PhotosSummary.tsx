import { Button, Text } from '@mantine/core'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { photoLabel } from '../domain/labels'
import { usePhotoRecord } from '../service'
import { PhotoImage } from './PhotoImage'
import classes from './photos.module.css'

/** Últimas fotos, dentro de la ficha. */
export function PhotosSummary({ patientId }: { patientId: string }) {
  const { organization, can } = useOrganization()
  const { data, error, refetch } = usePhotoRecord(patientId)
  if (!can('clinical_photos.read')) return null
  const base = `/o/${organization.slug}/pacientes/${patientId}/fotos`
  return (
    <section className={clinical.block}>
      <header>
        <h2>Fotos</h2>
        <Button component={Link} to={base} variant="light">
          {data?.photos.length ? `Ver las ${data.photos.length} fotos` : 'Abrir fotos'}
        </Button>
      </header>
      {error ? (
        <Text>
          No pudimos cargar las fotos.{' '}
          <Button variant="subtle" onClick={() => void refetch()}>
            Reintentar
          </Button>
        </Text>
      ) : data && !data.photos.length ? (
        <Text c="dimmed">Todavía no hay fotos.</Text>
      ) : (
        <ul className={classes.grid} style={{ marginTop: 8 }}>
          {!data &&
            [0, 1, 2].map((i) => (
              <li key={i} className={classes.tile} aria-hidden>
                <span className={classes.frame} />
                <span>&nbsp;</span>
              </li>
            ))}
          {data?.photos.slice(0, 3).map((photo) => (
            <li key={photo.id}>
              <Link to={`${base}/${photo.id}`} className={classes.tile}>
                <PhotoImage photo={photo} size="thumbnail" decorative />
                <span>{photoLabel(photo)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
