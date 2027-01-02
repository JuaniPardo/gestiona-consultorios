import { ActionIcon, TextInput } from '@mantine/core'
import { X } from 'lucide-react'
import { useState } from 'react'
import { maskPhone } from '@/core/text'
import { patientName, type Patient } from '../types'
import classes from './PatientSelector.module.css'
import { PatientMatches } from './PatientMatches'

export type PatientRef = Pick<Patient, 'id' | 'firstName' | 'lastName' | 'phone'>

interface PatientSelectorProps {
  value: PatientRef | null
  onChange: (patient: PatientRef | null) => void
  /** Abre el alta. Al terminar, quien llama vuelve acá con la ficha elegida. */
  onCreate: (query: string) => void
  initialQuery?: string
}

/** Buscador de pacientes reutilizable: elegir, quitar o crear sin perder el lugar. */
export function PatientSelector({ value, onChange, onCreate, initialQuery = '' }: PatientSelectorProps) {
  const [query, setQuery] = useState(initialQuery)
  if (value) return <SelectedPatient patient={value} onRemove={() => onChange(null)} />
  return (
    <div className={classes.selector}>
      <TextInput
        label="Paciente"
        placeholder="Nombre, apellido o teléfono"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      <PatientMatches query={query} onSelect={onChange} onCreate={() => onCreate(query)} />
    </div>
  )
}

export function SelectedPatient({ patient, onRemove }: { patient: PatientRef; onRemove: () => void }) {
  return (
    <div className={classes.selected}>
      <span>
        <small>Paciente</small>
        <strong>{patientName(patient)}</strong>
        <small>{patient.phone ? maskPhone(patient.phone) : 'Sin teléfono'}</small>
      </span>
      <ActionIcon aria-label={`Quitar a ${patientName(patient)}`} onClick={onRemove}>
        <X size={20} />
      </ActionIcon>
    </div>
  )
}
