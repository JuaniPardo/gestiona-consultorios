import { Tabs } from '@mantine/core'
import { useParams, useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { Compare } from '../components/Compare'
import { Consents } from '../components/Consents'
import { Gallery } from '../components/Gallery'
import { PhotosShell } from '../components/PhotosShell'

const TABS = ['galeria', 'comparar', 'autorizaciones'] as const

export function PhotosPage() {
  const { patientId = '' } = useParams()
  const { organization } = useOrganization()
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t === params.get('ver')) ?? 'galeria'
  return (
    <PhotosShell
      // Cambiar de paciente descarta todo lo que estaba abierto de la anterior.
      key={patientId}
      patientId={patientId}
      title="Fotos y autorizaciones"
      backTo={`/o/${organization.slug}/pacientes/${patientId}`}
      backLabel="Volver a la ficha"
    >
      {(record, refreshing) => (
        <Tabs
          value={tab}
          onChange={(value) => setParams(value && value !== 'galeria' ? { ver: value } : {}, { replace: true })}
          keepMounted={false}
        >
          <Tabs.List grow mb="md">
            <Tabs.Tab value="galeria" h={44}>Galería</Tabs.Tab>
            <Tabs.Tab value="comparar" h={44}>Comparar</Tabs.Tab>
            <Tabs.Tab value="autorizaciones" h={44}>Autorizaciones</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="galeria">
            <div className={clinical.stack}>
              <Gallery patientId={patientId} record={record} refreshing={refreshing} />
            </div>
          </Tabs.Panel>
          <Tabs.Panel value="comparar">
            <div className={clinical.stack}>
              <Compare record={record} />
            </div>
          </Tabs.Panel>
          <Tabs.Panel value="autorizaciones">
            <div className={clinical.stack} style={{ maxWidth: 720 }}>
              <Consents patientId={patientId} record={record} />
            </div>
          </Tabs.Panel>
        </Tabs>
      )}
    </PhotosShell>
  )
}
