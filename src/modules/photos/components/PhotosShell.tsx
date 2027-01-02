import { ActionIcon, Button, Title } from '@mantine/core'
import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import clinical from '@/modules/clinical/components/clinical.module.css'
import type { NoCareRelationshipDetails } from '@/modules/clinical/types'
import { usePatient } from '@/modules/patients/service'
import { patientName } from '@/modules/patients/types'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { usePhotoRecord } from '../service'
import type { PhotoRecord } from '../types'
import { DemoNotice } from './DemoNotice'

interface PhotosShellProps {
  patientId: string
  title: string
  backTo: string
  backLabel: string
  /** `refreshing`: lo mostrado puede ser anterior a una consulta recién empezada. */
  children: (record: PhotoRecord, refreshing: boolean) => ReactNode
}

/** Permiso, identidad de la paciente y estados comunes a todas las pantallas de fotos. */
export function PhotosShell({ patientId, title, backTo, backLabel, children }: PhotosShellProps) {
  const { organization, can } = useOrganization()
  const allowed = can('clinical_photos.read')
  const { data: patient } = usePatient(patientId)
  const { data: record, error, refetch, isFetching } = usePhotoRecord(patientId)

  // También con un enlace directo: sin permiso no se pide nada a la API.
  if (!allowed) return <NoAccessState />
  const details = isApiError(error, 'permission_denied') ? (error.details as NoCareRelationshipDetails | undefined) : undefined
  return (
    <>
      <header className={clinical.header}>
        <ActionIcon component={Link} to={backTo} aria-label={backLabel}>
          <ArrowLeft size={22} />
        </ActionIcon>
        <div className={clinical.identity}>
          <Title order={1}>{patient ? patientName(patient) : 'Fotos'}</Title>
          <p>{title}</p>
        </div>
      </header>
      {/* Ante un error no queda a la vista una imagen que quizá ya no esté autorizada. */}
      {details?.reason === 'no_care_relationship' ? (
        <EmptyState
          title="Todavía no atendés a esta paciente"
          action={<Button component={Link} to={`/o/${organization.slug}/pacientes/${patientId}`}>Ir a su ficha</Button>}
        >
          Para ver sus fotos, abrí primero su historia indicando el motivo.
        </EmptyState>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !record ? (
        <LoadingState label="Abriendo las fotos" />
      ) : (
        <div className={clinical.stack}>
          <DemoNotice />
          {children(record, isFetching)}
        </div>
      )}
    </>
  )
}
