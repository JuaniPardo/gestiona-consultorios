import { ActionIcon, Button, Checkbox, TextInput } from '@mantine/core'
import { Plus, Trash2 } from 'lucide-react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { newId } from '@/core/ids'
import { Chip, ChipGroup } from '@/shared/Chip'
import { formatHistoryInstant } from '../domain/labels'
import type { DraftProcedure, DraftProduct } from '../types'
import classes from './consultation.module.css'
import { TextAdder } from './TextAdder'

interface ProcedureFieldsProps {
  value: DraftProcedure
  onChange: (update: (current: DraftProcedure) => DraftProcedure) => void
  onRemove: () => void
  problems: Record<string, string>
}

export function ProcedureFields({ value, onChange, onRemove, problems }: ProcedureFieldsProps) {
  const { organization } = useOrganization()
  const name = value.name || 'este procedimiento'
  const setProduct = (id: string, patch: Partial<DraftProduct>) =>
    onChange((c) => ({ ...c, products: c.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
  const product = (p: DraftProduct, field: 'name' | 'amount' | 'unit' | 'lot') => ({
    value: p[field],
    onChange: (event: { currentTarget: { value: string } }) => setProduct(p.id, { [field]: event.currentTarget.value }),
    error: problems[`${p.id}.${field}`],
    autoComplete: 'off',
  })
  const zones = [...new Set([...value.zoneOptions, ...value.zones])]
  const toggleZone = (zone: string) =>
    onChange((c) => ({ ...c, zones: c.zones.includes(zone) ? c.zones.filter((z) => z !== zone) : [...c.zones, zone] }))

  return (
    <div className={classes.procedure} role="group" aria-label={value.name || 'Procedimiento'}>
      <div className={classes.withRemove}>
        <TextInput
          label="Procedimiento"
          value={value.name}
          onChange={(event) => {
            const next = event.currentTarget.value
            onChange((c) => ({ ...c, name: next }))
          }}
          error={problems[`${value.id}.name`]}
          autoComplete="off"
        />
        <ActionIcon aria-label={`Quitar ${name}`} title="Quitar" onClick={onRemove}>
          <Trash2 size={20} />
        </ActionIcon>
      </div>

      {value.copiedFrom && (
        <Checkbox
          label={`Revisé zonas y productos. Vienen del ${formatHistoryInstant(value.copiedFrom, organization.timezone).toLowerCase()}`}
          checked={value.reviewed}
          onChange={(event) => {
            const reviewed = event.currentTarget.checked
            onChange((c) => ({ ...c, reviewed }))
          }}
          error={problems[`${value.id}.reviewed`]}
        />
      )}

      <div>
        <p className={classes.label}>Zonas tratadas</p>
        <ChipGroup label={`Zonas de ${name}`}>
          {zones.map((zone) => (
            <Chip key={zone} selected={value.zones.includes(zone)} onClick={() => toggleZone(zone)}>
              {zone}
            </Chip>
          ))}
        </ChipGroup>
        <TextAdder
          label={`Otra zona de ${name}`}
          placeholder="Otra zona"
          onAdd={(zone) => onChange((c) => (c.zones.includes(zone) ? c : { ...c, zones: [...c.zones, zone] }))}
        />
      </div>

      {value.products.map((p) => (
        <div key={p.id} className={classes.product} role="group" aria-label={p.name || 'Producto'}>
          <div className={classes.withRemove}>
            <TextInput label="Producto" {...product(p, 'name')} />
            <ActionIcon
              aria-label={`Quitar ${p.name || 'este producto'}`}
              title="Quitar"
              onClick={() => onChange((c) => ({ ...c, products: c.products.filter((x) => x.id !== p.id) }))}
            >
              <Trash2 size={20} />
            </ActionIcon>
          </div>
          <div className={classes.amounts}>
            <TextInput
              label="Cantidad"
              inputMode="decimal"
              {...product(p, 'amount')}
            />
            <TextInput label="Unidad" {...product(p, 'unit')} />
            <TextInput label="Lote" placeholder="Opcional" {...product(p, 'lot')} />
          </div>
          {p.previousAmount && <p className={classes.hint}>La vez anterior: {p.previousAmount}</p>}
        </div>
      ))}
      <Button
        variant="subtle"
        px={0}
        style={{ alignSelf: 'flex-start' }}
        leftSection={<Plus size={18} aria-hidden />}
        onClick={() =>
          onChange((c) => ({ ...c, products: [...c.products, { id: newId(), name: '', amount: '', unit: '', lot: '' }] }))
        }
      >
        Agregar producto
      </Button>
    </div>
  )
}
