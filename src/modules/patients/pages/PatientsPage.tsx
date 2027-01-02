import { Button, Text, TextInput } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { Search, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { maskPhone } from '@/core/text'
import { Page } from '@/shared/Page'
import { Sheet } from '@/shared/Sheet'
import { EmptyState, ErrorState, LoadingState } from '@/shared/states'
import { PatientAvatar } from '../components/PatientAvatar'
import { PatientForm } from '../components/PatientForm'
import { patientFromQuery } from '../components/PatientMatches'
import { usePatients } from '../service'
import { patientName } from '../types'
import classes from './PatientsPage.module.css'

const PAGE_SIZE = 30

export function PatientsPage() {
  const { organization, can } = useOrganization()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [search] = useDebouncedValue(query, 120)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [creating, setCreating] = useState(false)
  const { data, error, refetch } = usePatients(search, { limit })
  const pathTo = (id: string) => `/o/${organization.slug}/pacientes/${id}`

  const createButton = can('patients.write') && (
    <Button leftSection={<UserPlus size={18} aria-hidden />} onClick={() => setCreating(true)}>
      Crear paciente
    </Button>
  )

  return (
    <Page title="Pacientes" actions={createButton}>
      <div className={classes.column}>
        <TextInput
          type="search"
          aria-label="Buscar pacientes"
          placeholder="Nombre, apellido o teléfono"
          size="lg"
          autoComplete="off"
          leftSection={<Search size={20} aria-hidden />}
          value={query}
          onChange={(e) => {
            const q = e.currentTarget.value
            setLimit(PAGE_SIZE)
            setParams(q ? { q } : {}, { replace: true })
          }}
        />
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : !data ? (
          <LoadingState label="Cargando pacientes" />
        ) : data.total === 0 ? (
          <EmptyState title="No encontramos a nadie" action={createButton}>
            Probá con parte del nombre o los últimos números del teléfono.
          </EmptyState>
        ) : (
          <>
            <Text size="sm" c="dimmed" my="sm" role="status">
              {data.total} {data.total === 1 ? 'paciente' : 'pacientes'}
            </Text>
            <ul className={classes.list}>
              {data.items.map((p) => (
                <li key={p.id}>
                  <Link to={pathTo(p.id)}>
                    <PatientAvatar patient={p} />
                    <strong>{patientName(p)}</strong>
                    <span>{p.phone ? maskPhone(p.phone) : 'Sin teléfono'}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {data.total > data.items.length && (
              <Button variant="subtle" fullWidth mt="sm" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                Ver más
              </Button>
            )}
          </>
        )}
      </div>
      <Sheet opened={creating} onClose={() => setCreating(false)} title="Nueva paciente">
        <PatientForm
          initial={patientFromQuery(query)}
          onCancel={() => setCreating(false)}
          onDone={(patient) => void navigate(pathTo(patient.id))}
        />
      </Sheet>
    </Page>
  )
}
