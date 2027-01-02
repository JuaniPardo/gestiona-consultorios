import { Button, Textarea, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { Chip, ChipGroup } from '@/shared/Chip'
import { addIndications, blankProcedure, fromPrevious, fromTemplate } from '../domain/encounter'
import { formatHistoryInstant } from '../domain/labels'
import { useTemplates } from '../service'
import type { DraftProcedure, EncounterDraftContent, EncounterView } from '../types'
import classes from './consultation.module.css'
import { ProcedureFields } from './ProcedureFields'
import { TemplatesSheet } from './TemplatesSheet'

interface EncounterFieldsProps {
  value: EncounterDraftContent
  /** Recibe una función: dos cambios seguidos nunca se pisan. */
  onChange: (update: (current: EncounterDraftContent) => EncounterDraftContent) => void
  problems: Record<string, string>
  /** Última visita con procedimiento, para repetir su estructura. */
  previous?: EncounterView
}

/** Campos de una visita. Los comparten la consulta abierta y la corrección de una cerrada. */
export function EncounterFields({ value, onChange, problems, previous }: EncounterFieldsProps) {
  const { organization, can } = useOrganization()
  const { data: templates = [], error } = useTemplates()
  const [editingTemplates, setEditingTemplates] = useState(false)

  const text = (name: 'reason' | 'objective' | 'evaluation' | 'indications') => ({
    value: value[name],
    onChange: (event: { currentTarget: { value: string } }) => {
      const next = event.currentTarget.value
      onChange((c) => ({ ...c, [name]: next }))
    },
    error: problems[name],
  })
  const add = (procedures: DraftProcedure[], indications?: string) =>
    onChange((c) => ({
      ...c, procedures: [...c.procedures, ...procedures], indications: addIndications(c.indications, indications),
    }))

  return (
    <div className={classes.fields}>
      <TextInput label="Motivo" placeholder="Por qué viene hoy" autoComplete="off" {...text('reason')} />
      <Textarea label="Objetivo de la paciente" description="Opcional" autosize minRows={1} {...text('objective')} />
      <Textarea label="Evaluación" description="Opcional" autosize minRows={3} {...text('evaluation')} />

      <section className={classes.procedures} aria-label="Qué se hizo">
        <h2>Qué se hizo</h2>
        {value.procedures.map((procedure) => (
          <ProcedureFields
            key={procedure.id}
            value={procedure}
            problems={problems}
            onChange={(update) =>
              onChange((c) => ({ ...c, procedures: c.procedures.map((p) => (p.id === procedure.id ? update(p) : p)) }))
            }
            onRemove={() => onChange((c) => ({ ...c, procedures: c.procedures.filter((p) => p.id !== procedure.id) }))}
          />
        ))}
        <p className={classes.hint}>
          {value.procedures.length ? 'Agregar otro procedimiento' : 'Si solo conversaron, dejalo vacío.'}
        </p>
        <ChipGroup label="Agregar procedimiento">
          {previous && !value.procedures.length && (
            <Chip
              detail={formatHistoryInstant(previous.occurredAt, organization.timezone).toLowerCase()}
              onClick={() => add(previous.procedures.map((p) => fromPrevious(p, previous.occurredAt)))}
            >
              Repetir lo de la última vez
            </Chip>
          )}
          {templates.map((template) => (
            <Chip key={template.id} label={`Agregar ${template.name}`} onClick={() => add([fromTemplate(template)], template.indications)}>
              {template.name}
            </Chip>
          ))}
          <Chip label="Agregar otro procedimiento" onClick={() => add([blankProcedure()])}>
            Otro
          </Chip>
        </ChipGroup>
        {error && <p className={classes.hint}>No pudimos traer las plantillas. Podés usar «Otro».</p>}
        {can('clinical_records.write') && (
          <Button variant="subtle" px={0} style={{ alignSelf: 'flex-start' }} onClick={() => setEditingTemplates(true)}>
            Editar plantillas
          </Button>
        )}
      </section>

      <Textarea label="Indicaciones" description="Opcional. Las plantillas suman las suyas" autosize minRows={2} {...text('indications')} />
      <TemplatesSheet opened={editingTemplates} onClose={() => setEditingTemplates(false)} />
    </div>
  )
}
