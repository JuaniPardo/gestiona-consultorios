import { Button } from '@mantine/core'
import { Link, useParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { localTimeOf } from '@/core/time'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { Facts } from '@/modules/clinical/components/Facts'
import { formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { EmptyState } from '@/shared/states'
import { PhotoImage } from '../components/PhotoImage'
import classes from '../components/photos.module.css'
import { PhotosShell } from '../components/PhotosShell'
import { PhotoUses } from '../components/PhotoUses'
import { VoidPhoto } from '../components/VoidPhoto'
import { VIEW_LABELS, visitTitle, ZONE_LABELS } from '../domain/labels'
import { onlyDayKnown } from '../domain/takenOn'

export function PhotoPage() {
  const { patientId = '', photoId = '' } = useParams()
  const { organization } = useOrganization()
  const tz = organization.timezone
  const gallery = `/o/${organization.slug}/pacientes/${patientId}/fotos`
  return (
    <PhotosShell key={photoId} patientId={patientId} title="Foto clínica" backTo={gallery} backLabel="Volver a las fotos">
      {(record) => {
        const photo = record.photos.find((p) => p.id === photoId)
        if (!photo) {
          return (
            <EmptyState title="No encontramos esa foto" action={<Button component={Link} to={gallery}>Ver sus fotos</Button>}>
              Puede que el enlace esté incompleto.
            </EmptyState>
          )
        }
        const visit = record.visits.find((v) => v.id === photo.encounterId)
        return (
          <div className={classes.single}>
            <figure>
              <PhotoImage photo={photo} size="original" />
            </figure>
            <div className={clinical.stack}>
              <div className={clinical.surface}>
                <Facts
                  items={[
                    ['Zona', ZONE_LABELS[photo.zone]],
                    ['Vista', VIEW_LABELS[photo.view]],
                    ['Visita', visit && `${visitTitle(visit)}. ${formatHistoryInstant(visit.occurredAt, tz)}`],
                    ['Tomada', onlyDayKnown(photo.takenAt, tz)
                      ? `${formatHistoryInstant(photo.takenAt, tz)}. La subió ${photo.authorName}`
                      : `${formatHistoryInstant(photo.takenAt, tz)}, ${localTimeOf(photo.takenAt, tz)}, por ${photo.authorName}`],
                  ]}
                />
              </div>
              <PhotoUses photo={photo} record={record} />
              <VoidPhoto photo={photo} />
            </div>
          </div>
        )
      }}
    </PhotosShell>
  )
}
