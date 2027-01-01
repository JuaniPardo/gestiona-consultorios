import { Select } from '@mantine/core'
import { normalizeText } from '@/core/text'
import type { Service } from '@/modules/catalog/types'

interface ServiceSelectProps {
  label: string
  services: Service[]
  value: string | null
  description?: string
  onChange: (serviceId: string) => void
}

/** Encuentra por nombre o por cualquier abreviatura del diccionario. */
export function ServiceSelect({ label, services, value, description, onChange }: ServiceSelectProps) {
  const terms = new Map(services.map((s) => [s.id, [s.name, ...s.aliases].map(normalizeText)]))
  return (
    <Select
      aria-label={label}
      placeholder="Elegir servicio"
      description={description}
      inputWrapperOrder={['input', 'description']}
      data={services.map((s) => ({ value: s.id, label: s.name }))}
      value={value}
      onChange={(next) => next && onChange(next)}
      searchable
      allowDeselect={false}
      selectFirstOptionOnChange
      openOnFocus
      nothingFoundMessage="Ningún servicio coincide"
      filter={({ options, search }) => {
        const query = normalizeText(search)
        return options.filter((o) => 'value' in o && terms.get(String(o.value))?.some((t) => t.includes(query)))
      }}
      data-service-input
    />
  )
}
