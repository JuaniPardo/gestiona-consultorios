import { Button, Stack, Text } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { UserPlus } from 'lucide-react'
import { capitalize } from '@/core/text'
import { usePatients } from '../service'
import type { Patient } from '../types'
import { PatientOption } from './PatientOption'

interface PatientMatchesProps {
  /** Nombre, apellido o teléfono. */
  query: string
  limit?: number
  onSelect: (patient: Patient) => void
  onCreate: () => void
}

/** Candidatas para un texto. Nunca elige sola, aunque haya una única coincidencia. */
export function PatientMatches({ query, limit = 4, onSelect, onCreate }: PatientMatchesProps) {
  const [search] = useDebouncedValue(query.trim(), 120)
  const { data, error, isLoading, isPlaceholderData } = usePatients(search, { limit, enabled: search.length > 1 })
  if (query.trim().length < 2) return null
  // El alta aparece junto con los resultados: si llegaran después, la correrían justo al tocarla.
  const settled = search === query.trim() && !isLoading && !isPlaceholderData
  const rest = data ? data.total - data.items.length : 0
  return (
    <Stack gap="sm" aria-live="polite">
      {error && <Text c="danger">No pudimos buscar pacientes. Podés reservar igual.</Text>}
      {data?.items.map((patient) => (
        <PatientOption key={patient.id} patient={patient} onSelect={() => onSelect(patient)} />
      ))}
      {rest > 0 && (
        <Text size="sm" c="dimmed">
          Hay {rest} más. Sumá el apellido o el teléfono para achicar la lista.
        </Text>
      )}
      {data?.total === 0 && (
        <Text size="sm" c="dimmed">
          No hay fichas que coincidan.
        </Text>
      )}
      {settled && (
        <Button variant="light" leftSection={<UserPlus size={18} aria-hidden />} onClick={onCreate}>
          Crear paciente «{capitalize(query.trim())}»
        </Button>
      )}
    </Stack>
  )
}

/** Precarga el alta con lo que ya se escribió. */
export function patientFromQuery(query: string): { firstName: string; lastName: string; phone: string } {
  const text = query.trim()
  if (/^[\d\s+()\-.]+$/.test(text)) return { firstName: '', lastName: '', phone: text }
  const [firstName = '', ...rest] = text.split(/\s+/).map(capitalize)
  return { firstName, lastName: rest.join(' '), phone: '' }
}
