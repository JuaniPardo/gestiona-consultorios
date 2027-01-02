import { Accordion, Badge, Button, Text } from '@mantine/core'
import { useState } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { formatLongDate, today } from '@/core/time'
import clinical from '@/modules/clinical/components/clinical.module.css'
import { Facts } from '@/modules/clinical/components/Facts'
import { formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { Sheet } from '@/shared/Sheet'
import { lastDecision, summarizeUse, type UseSummary } from '../domain/consent'
import { describeScope, STATE_COLORS, STATE_LABELS, USE_LABELS } from '../domain/labels'
import { IMAGE_USES, type DecisionUse, type PhotoRecord } from '../types'
import { DecisionForm } from './DecisionForm'

const summaryLabel = ({ state, granted, total }: UseSummary) =>
  state === 'partial' ? `Autorizado en ${granted} de ${total} fotos` : STATE_LABELS[state]

const HELP: Record<DecisionUse, string> = {
  clinical_documentation: 'Por qué se toman fotos para la historia. No autoriza ningún otro uso.',
  show_to_patients: 'Enseñar un resultado durante la consulta de otra persona.',
  social_media: 'Publicar en las redes del consultorio.',
  teaching: 'Usar en clases, cursos o presentaciones.',
}

export function Consents({ patientId, record }: { patientId: string; record: PhotoRecord }) {
  const { organization, can } = useOrganization()
  const tz = organization.timezone
  const [editing, setEditing] = useState<DecisionUse | null>(null)
  const date = (instant: string) => formatHistoryInstant(instant, tz).toLowerCase()

  const card = (use: DecisionUse) => {
    const last = lastDecision(record.decisions, use)
    const clinicalUse = use === 'clinical_documentation'
    const summary: UseSummary = clinicalUse
      ? { state: last ? 'granted' : 'unrecorded', granted: 0, total: 0 }
      : summarizeUse(record.decisions, record.photos, use, today(tz))
    return (
      <section key={use} className={clinical.surface} aria-label={USE_LABELS[use]}>
        <div className={clinical.block}>
          <header>
            <h2>{USE_LABELS[use]}</h2>
            <Badge size="lg" variant="light" color={STATE_COLORS[summary.state]} tt="none">
              {clinicalUse && last ? 'Registrado' : summaryLabel(summary)}
            </Badge>
          </header>
        </div>
        <Text size="sm" c="dimmed" mb="sm">
          {HELP[use]}
        </Text>
        {last && (
          <Facts
            items={[
              ['Última decisión', !clinicalUse && `${STATE_LABELS[last.decision]}, ${date(last.recordedAt)}`],
              ['Alcance', !clinicalUse && describeScope(last.scope, record, (v) => date(v.occurredAt))],
              ['Vale hasta', last.expiresOn && formatLongDate(last.expiresOn)],
              [clinicalUse ? 'Fundamento' : 'Respaldo', last.evidence],
              ['Registró', `${last.authorName}, ${date(last.recordedAt)}`],
            ]}
          />
        )}
        {can('image_consents.manage') && (
          <Button variant="default" mt="md" onClick={() => setEditing(use)}>
            {clinicalUse ? (last ? 'Actualizar fundamento' : 'Registrar fundamento') : last ? 'Cambiar decisión' : 'Registrar decisión'}
          </Button>
        )}
      </section>
    )
  }

  return (
    <>
      {card('clinical_documentation')}
      <Text>
        Cada uso fuera de la historia se decide por separado. Sin una autorización vigente, la app no entrega la copia.
      </Text>
      {IMAGE_USES.map(card)}

      {record.decisions.length > 0 && (
        <Accordion>
          <Accordion.Item value="historial">
            <Accordion.Control>Historial de decisiones</Accordion.Control>
            <Accordion.Panel>
              <ul className={clinical.list}>
                {record.decisions.toReversed().map((d) => (
                  <li key={d.id} style={{ padding: '8px 0' }}>
                    <strong>
                      {USE_LABELS[d.use]}: {d.use === 'clinical_documentation' ? 'registrado' : STATE_LABELS[d.decision].toLowerCase()}
                    </strong>
                    {d.use !== 'clinical_documentation' && <div>{describeScope(d.scope, record, (v) => date(v.occurredAt))}</div>}
                    <div className={clinical.muted}>
                      {d.evidence}. {d.authorName}, {date(d.recordedAt)}
                    </div>
                  </li>
                ))}
              </ul>
            </Accordion.Panel>
          </Accordion.Item>
          {record.copies.length > 0 && (
            <Accordion.Item value="copias">
              <Accordion.Control>Copias entregadas ({record.copies.length})</Accordion.Control>
              <Accordion.Panel>
                <ul className={clinical.list}>
                  {record.copies.toReversed().map((c) => (
                    <li key={c.id} style={{ padding: '8px 0' }}>
                      <strong>{USE_LABELS[c.use]}</strong>
                      <div className={clinical.muted}>
                        {c.authorName}, {date(c.createdAt)}
                      </div>
                    </li>
                  ))}
                </ul>
              </Accordion.Panel>
            </Accordion.Item>
          )}
        </Accordion>
      )}

      <Sheet opened={editing !== null} onClose={() => setEditing(null)} title={editing ? USE_LABELS[editing] : ''}>
        {editing && <DecisionForm key={editing} use={editing} patientId={patientId} record={record} onDone={() => setEditing(null)} />}
      </Sheet>
    </>
  )
}
