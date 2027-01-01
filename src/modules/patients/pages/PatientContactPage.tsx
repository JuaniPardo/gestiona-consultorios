import { Button, Text } from '@mantine/core'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { formatPhone } from '@/core/text'
import { useBooking } from '@/modules/agenda/booking/BookingProvider'
import { Page } from '@/shared/Page'
import { Sheet } from '@/shared/Sheet'
import { ErrorState, LoadingState } from '@/shared/states'
import { PatientForm } from '../components/PatientForm'
import { usePatient } from '../service'
import { patientName } from '../types'

/** Datos de contacto. La ficha con historia clínica ocupa esta ruta más adelante. */
export function PatientContactPage() {
  const { patientId } = useParams()
  const { can } = useOrganization()
  const { openBooking } = useBooking()
  const { data: patient, error, refetch } = usePatient(patientId)
  const [editing, setEditing] = useState(false)
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!patient) return <LoadingState />
  return (
    <Page
      title={patientName(patient)}
      actions={
        can('appointments.write') && (
          <Button onClick={() => openBooking({ patient: { id: patient.id, firstName: patient.firstName, lastName: patient.lastName, phone: patient.phone } })}>
            Agendar
          </Button>
        )
      }
    >
      <Text>{patient.phone ? formatPhone(patient.phone) : 'Sin teléfono'}</Text>
      {patient.email && <Text>{patient.email}</Text>}
      {patient.administrativeNote && <Text mt="md">{patient.administrativeNote}</Text>}
      {can('patients.write') && (
        <Button mt="md" variant="default" onClick={() => setEditing(true)}>
          Editar datos
        </Button>
      )}
      <Sheet opened={editing} onClose={() => setEditing(false)} title="Editar datos">
        <PatientForm key={patient.version} patient={patient} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </Sheet>
    </Page>
  )
}
