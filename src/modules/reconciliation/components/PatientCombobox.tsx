import { Combobox, TextInput, useCombobox } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useLayoutEffect, useRef, useState } from 'react'
import { maskPhone } from '@/core/text'
import { usePatients } from '@/modules/patients/service'
import { patientName } from '@/modules/patients/types'
import { useSimilarPatients } from '../service'
import type { PatientOption } from '../types'
import classes from './fields.module.css'

const CREATE = '__create__'
const LIMIT = 8

interface PatientComboboxProps {
  label: string
  value: PatientOption | null
  /** Con qué se busca al abrir si todavía no hay nadie elegido. */
  initialQuery: string
  placeholder: string
  description?: string
  onChange: (patient: PatientOption) => void
  onCreate: (query: string) => void
}

/**
 * Buscador para una fila: se maneja entero con el teclado. Elegir es siempre un
 * acto explícito; abrir, escribir o salir nunca cambia a la paciente.
 */
export function PatientCombobox({ label, value, initialQuery, placeholder, description, onChange, onCreate }: PatientComboboxProps) {
  const [query, setQuery] = useState('')
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() })
  const opened = combobox.dropdownOpened
  const trimmed = query.trim()
  const [search] = useDebouncedValue(trimmed, 120)
  const { data, error, isPlaceholderData, isFetching } = usePatients(search, { limit: LIMIT, enabled: opened })
  // Nunca ofrecer resultados de una búsqueda anterior: un Enter rápido elegiría a otra persona.
  const ready = search === trimmed && data !== undefined && !isPlaceholderData
  const noMatches = ready && data.total === 0
  const similar = useSimilarPatients(search, opened && noMatches && search.length > 0)
  const similarItems = noMatches && !similar.isPlaceholderData ? (similar.data ?? []) : []
  const items: PatientOption[] = ready ? (noMatches ? similarItems : data.items) : []

  const input = useRef<HTMLInputElement>(null)
  // Una vez escrito el texto inicial: así lo primero que se teclea lo reemplaza.
  useLayoutEffect(() => {
    if (opened) input.current?.select()
  }, [opened])

  const open = () => {
    if (opened) return
    setQuery(value ? patientName(value) : initialQuery)
    combobox.openDropdown()
  }
  const submit = (id: string) => {
    combobox.closeDropdown()
    if (id === CREATE) return onCreate(trimmed)
    const chosen = items.find((p) => p.id === id)
    if (chosen) onChange(chosen)
  }

  return (
    <Combobox store={combobox} onOptionSubmit={submit} shadow="md" width="target" position="bottom-start">
      <Combobox.Target>
        <TextInput
          ref={input}
          aria-label={label}
          placeholder={placeholder}
          description={description}
          inputWrapperOrder={['input', 'description']}
          autoComplete="off"
          spellCheck={false}
          data-patient-input
          value={opened ? query : value ? patientName(value) : ''}
          onFocus={open}
          onClick={open}
          onBlur={() => combobox.closeDropdown()}
          onChange={(e) => {
            setQuery(e.currentTarget.value)
            combobox.openDropdown()
            combobox.resetSelectedOption()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && opened) {
              e.stopPropagation()
              combobox.closeDropdown()
            }
          }}
        />
      </Combobox.Target>
      <Combobox.Dropdown miw={300}>
        <Combobox.Options mah={320} style={{ overflowY: 'auto' }} aria-label="Pacientes">
          {similarItems.length > 0 && <div className={classes.note}>No hay coincidencia exacta. ¿Será alguna de estas?</div>}
          {items.map((patient) => (
            <Combobox.Option key={patient.id} value={patient.id} className={classes.option} active={patient.id === value?.id}>
              <span>{patientName(patient)}</span>
              <small>{patient.phone ? maskPhone(patient.phone) : 'Sin teléfono'}</small>
            </Combobox.Option>
          ))}
          {ready && data.total > data.items.length && (
            <div className={classes.note}>Hay {data.total - data.items.length} más. Sumá el apellido o el teléfono.</div>
          )}
          {error ? (
            <div className={classes.note}>No pudimos buscar pacientes. Probá de nuevo.</div>
          ) : (
            !ready && isFetching && <div className={classes.note}>Buscando…</div>
          )}
          {ready && trimmed && (
            <Combobox.Option value={CREATE} className={classes.create}>
              Crear nueva paciente «{trimmed}»
            </Combobox.Option>
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  )
}
