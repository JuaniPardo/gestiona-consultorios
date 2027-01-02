import { Accordion, Button, Text } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { localTimeOf } from '@/core/time'
import { EncounterPhotos } from '@/modules/photos/components/EncounterPhotos'
import { Chip, ChipGroup } from '@/shared/Chip'
import { describeDifference, formatElapsed, formatHistoryDate, formatHistoryInstant } from '../domain/labels'
import { describeOutcome } from '../domain/outcome'
import { diffPlans } from '../domain/plan'
import type { ClinicalRecord, EncounterView } from '../types'
import { Amendments, AmendSheet, contentFacts } from './Amendments'
import classes from './clinical.module.css'
import { Facts } from './Facts'

const SUMMARY = 'resumen'

/** Lo que se decidió en una visita. Lo realizado ya figura como procedimiento. */
function decisionsIn(record: ClinicalRecord, encounter: EncounterView): string[] {
  return record.planRevisions.flatMap((revision, i) =>
    revision.encounterId === encounter.id
      ? diffPlans(record.planRevisions[i - 1]?.steps ?? [], revision.steps)
          .filter((d) => !('status' in d && d.status === 'done'))
          .map(describeDifference)
      : [],
  )
}

interface TimelineProps {
  record: ClinicalRecord
  patientId: string
  openLatest: boolean
  onAddSummary?: () => void
}

export function Timeline({ record, patientId, openLatest, onAddSummary }: TimelineProps) {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const { encounters, initialSummary } = record
  const [treatment, setTreatment] = useState<string | null>(null)
  const [open, setOpen] = useState<string[]>(openLatest && encounters[0] ? [encounters[0].id] : [])

  const [amending, setAmending] = useState<EncounterView | null>(null)

  const treatments = [...new Set(encounters.flatMap((e) => e.procedures.map((p) => p.name)))]
  const shown = treatment ? encounters.filter((e) => e.procedures.some((p) => p.name === treatment)) : encounters

  return (
    <section className={classes.block}>
      <header>
        <h2>Cronología</h2>
      </header>
      {treatments.length > 1 && (
        <ChipGroup label="Filtrar por tratamiento">
          <Chip selected={!treatment} onClick={() => setTreatment(null)}>
            Todo
          </Chip>
          {treatments.map((name) => (
            <Chip key={name} selected={treatment === name} onClick={() => setTreatment(name)}>
              {name}
            </Chip>
          ))}
        </ChipGroup>
      )}
      {!encounters.length && <Text c="dimmed">Todavía no hay visitas registradas.</Text>}

      {/* Sin animación: al desplegarse corría los botones de la visita justo al tocarlos. */}
      <Accordion multiple value={open} onChange={setOpen} chevronPosition="right" mt="sm" transitionDuration={0}>
        {shown.map((encounter) => {
          const decisions = decisionsIn(record, encounter)
          return (
            <Accordion.Item key={encounter.id} value={encounter.id}>
              <Accordion.Control>
                <span className={classes.visitTitle}>
                  {encounter.procedures.map((p) => p.name).join(', ') || `Sin procedimiento: ${encounter.reason}`}
                </span>
                <span className={classes.muted}>
                  {formatHistoryInstant(encounter.occurredAt, tz)}, {formatElapsed(encounter.occurredAt, tz)}
                </span>
              </Accordion.Control>
              <Accordion.Panel>
                <Facts
                  items={[
                    ...contentFacts(encounter),
                    [
                      'Qué se decidió para el plan',
                      decisions.length > 0 && (
                        <ul className={classes.changes}>
                          {decisions.map((text) => (
                            <li key={text}>{text}</li>
                          ))}
                        </ul>
                      ),
                    ],
                    ['Cómo sigue', describeOutcome(encounter.outcome, record.followUps, tz)],
                  ]}
                />
                <EncounterPhotos patientId={encounter.patientId} encounterId={encounter.id} />
                <Text size="sm" c="dimmed" mt="md">
                  Cerrada por {encounter.professionalName}, {localTimeOf(encounter.closedAt, tz)}
                  {!encounter.appointmentId && '. Sin turno previo'}
                </Text>
                <Amendments encounter={encounter} />
                {can('clinical_records.write') && (
                  <Button variant="subtle" px={0} onClick={() => setAmending(encounter)}>
                    Corregir esta visita
                  </Button>
                )}
              </Accordion.Panel>
            </Accordion.Item>
          )
        })}
        {initialSummary && !treatment && (
          <Accordion.Item value={SUMMARY}>
            <Accordion.Control>
              <span className={classes.visitTitle}>Antes de usar el sistema</span>
              <span className={classes.muted}>Resumen al {formatHistoryDate(initialSummary.asOf, tz).toLowerCase()}</span>
            </Accordion.Control>
            <Accordion.Panel>
              <Facts items={[['Resumen', initialSummary.text], ['De dónde sale', initialSummary.source]]} />
              <Text size="sm" c="dimmed" mt="md">
                Cargado por {initialSummary.authorName}, {formatHistoryInstant(initialSummary.recordedAt, tz).toLowerCase()}
              </Text>
            </Accordion.Panel>
          </Accordion.Item>
        )}
      </Accordion>

      {!initialSummary && onAddSummary && (
        <Button variant="default" mt="md" onClick={onAddSummary}>
          Agregar resumen anterior
        </Button>
      )}
      <AmendSheet patientId={patientId} encounter={amending} onClose={() => setAmending(null)} />
    </section>
  )
}
