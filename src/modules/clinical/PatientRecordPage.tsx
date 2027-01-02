import { ActionIcon, Button, Text, Title, UnstyledButton } from '@mantine/core'
import { ArrowLeft, UserPen } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { formatPhone } from '@/core/text'
import { PatientAvatar } from '@/modules/patients/components/PatientAvatar'
import { PatientForm } from '@/modules/patients/components/PatientForm'
import { PatientPhotoField } from '@/modules/patients/components/PatientPhotoField'
import { usePatient } from '@/modules/patients/service'
import { patientName } from '@/modules/patients/types'
import { Sheet } from '@/shared/Sheet'
import { EmptyState, ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import classes from './components/clinical.module.css'
import { ClinicalRecordView } from './components/ClinicalRecordView'
import { Facts } from './components/Facts'
import { NextAppointment } from './components/RecordSummary'

/** Ficha. Todo el equipo ve los datos de contacto; la historia, solo el rol médico. */
export function PatientRecordPage() {
  const { patientId = '' } = useParams()
  const { can } = useOrganization()
  if (!can('patients.read')) return <NoAccessState />
  // Cambiar de paciente descarta todo lo que estaba abierto de la anterior.
  return <PatientRecord key={patientId} patientId={patientId} />
}

function PatientRecord({ patientId }: { patientId: string }) {
  const { organization, can } = useOrganization()
  const navigate = useNavigate()
  const location = useLocation()
  const [editing, setEditing] = useState(false)
  const { data: patient, error, refetch } = usePatient(patientId)
  const list = `/o/${organization.slug}/pacientes`

  // Quien llega desde la agenda vuelve al mismo día; con un enlace directo, al listado.
  const goBack = () => void (location.key === 'default' ? navigate(list) : navigate(-1))

  if (isApiError(error, 'not_found')) {
    return (
      <EmptyState title="No encontramos esa ficha" action={<Button component={Link} to={list}>Ver pacientes</Button>}>
        Puede que el enlace esté incompleto.
      </EmptyState>
    )
  }
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!patient) return <LoadingState label="Abriendo la ficha" />

  return (
    <>
      <header className={classes.header}>
        <ActionIcon aria-label="Volver" onClick={goBack}>
          <ArrowLeft size={22} />
        </ActionIcon>
        {can('patient_avatars.write') ? (
          <UnstyledButton className={classes.avatar} aria-label="Foto de perfil" title="Foto de perfil" onClick={() => setEditing(true)}>
            <PatientAvatar patient={patient} size={48} />
          </UnstyledButton>
        ) : (
          <PatientAvatar patient={patient} size={48} />
        )}
        <div className={classes.identity}>
          <Title order={1}>{patientName(patient)}</Title>
          <p>{patient.phone ? formatPhone(patient.phone) : 'Sin teléfono'}</p>
        </div>
        {can('patients.write') && (
          <ActionIcon variant="default" aria-label="Editar datos" title="Editar datos" onClick={() => setEditing(true)}>
            <UserPen size={20} />
          </ActionIcon>
        )}
      </header>

      {can('clinical_records.read') ? (
        <ClinicalRecordView patient={patient} />
      ) : (
        <div className={classes.stack}>
          <section className={classes.block}>
            <h2>Próximo turno</h2>
            <NextAppointment patient={patient} />
          </section>
          <section className={classes.block}>
            <h2>Datos administrativos</h2>
            {patient.email || patient.administrativeNote ? (
              <Facts items={[['Correo', patient.email], ['Nota administrativa', patient.administrativeNote]]} />
            ) : (
              <Text c="dimmed">No hay correo ni notas cargadas.</Text>
            )}
          </section>
        </div>
      )}

      <Sheet opened={editing} onClose={() => setEditing(false)} title="Editar datos">
        {can('patient_avatars.write') && <PatientPhotoField patient={patient} />}
        <PatientForm patient={patient} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </Sheet>
    </>
  )
}
