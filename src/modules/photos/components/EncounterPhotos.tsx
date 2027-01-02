import { Button, Text } from '@mantine/core'
import { Images } from 'lucide-react'
import { Link } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { usePhotoRecord } from '../service'

/** Entrada a las fotos de una visita, para la cronología o la consulta abierta. */
export function EncounterPhotos({ patientId, encounterId }: { patientId: string; encounterId: string }) {
  const { organization, can } = useOrganization()
  const { data } = usePhotoRecord(patientId)
  if (!can('clinical_photos.read')) return null
  const count = data?.photos.filter((p) => p.encounterId === encounterId).length
  if (count === 0 && !can('clinical_photos.write')) return <Text c="dimmed">Sin fotos.</Text>
  return (
    <Button
      component={Link}
      to={`/o/${organization.slug}/pacientes/${patientId}/fotos?visita=${encounterId}`}
      variant="default"
      mt="md"
      leftSection={<Images size={18} aria-hidden />}
    >
      {/* Mientras carga ya ocupa su lugar, para no correr lo que sigue. */}
      {count === undefined ? 'Fotos de esta visita' : count ? `Fotos de esta visita (${count})` : 'Agregar fotos'}
    </Button>
  )
}
