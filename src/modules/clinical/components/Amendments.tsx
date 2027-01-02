import { Alert, Button, Collapse, Text, TextInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useRef, useState, type ReactNode } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { localTimeOf } from '@/core/time'
import { Fields } from '@/shared/Fields'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { EncounterFields } from '../consultation/EncounterFields'
import { checkContent, toDraftContent } from '../domain/encounter'
import { formatHistoryInstant } from '../domain/labels'
import { useAmendEncounter } from '../service'
import type { EncounterContent, EncounterDraftContent, EncounterView } from '../types'
import classes from './clinical.module.css'
import { Facts } from './Facts'
import { Procedures } from './Procedures'

// oxlint-disable-next-line react/only-export-components
export const contentFacts = (content: EncounterContent): [string, ReactNode][] => [
  ['Motivo', content.reason],
  ['Objetivo de la paciente', content.objective],
  ['Evaluación', content.evaluation],
  ['Qué se hizo', <Procedures key="p" procedures={content.procedures} />],
  ['Indicaciones', content.indications],
]

/** Quién corrigió, cuándo y por qué, con cada versión anterior completa. */
export function Amendments({ encounter }: { encounter: EncounterView }) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const [open, setOpen] = useState(false)
  const { original, amendments } = encounter
  if (!original) return null
  // Lo que decía antes de cada corrección.
  const before = [original, ...amendments.map((a) => a.content)]
  return (
    <div style={{ marginTop: 8 }}>
      {amendments.map((a) => (
        <Text key={a.id} size="sm">
          Corregida por {a.authorName}, {formatHistoryInstant(a.createdAt, tz).toLowerCase()}, {localTimeOf(a.createdAt, tz)}. Motivo: {a.reason}
        </Text>
      ))}
      <Button variant="subtle" px={0} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Ocultar el original' : amendments.length > 1 ? 'Ver el original y los cambios' : 'Ver el original'}
      </Button>
      <Collapse expanded={open}>
        {before.slice(0, -1).map((content, i) => (
          <div key={i} className={classes.surface} style={{ marginBottom: 8 }}>
            <Text size="sm" fw={600} mb="sm">
              {i === 0 ? 'Como se cerró' : `Después de la corrección ${i}`}
            </Text>
            <Facts items={contentFacts(content)} />
          </div>
        ))}
      </Collapse>
    </div>
  )
}

interface AmendDraft {
  content: EncounterDraftContent
  reason: string
  baseNumber: number
}

/** HC-02. La visita cerrada no se pisa: la corrección se guarda aparte, con su motivo. */
export function AmendSheet({ patientId, encounter, onClose }: { patientId: string; encounter: EncounterView | null; onClose: () => void }) {
  // Cerrar sin querer no borra lo escrito. Solo en memoria, por ser clínico.
  const [drafts, setDrafts] = useState<Record<string, AmendDraft | undefined>>({})
  const [shown, setShown] = useState(encounter)
  if (encounter && encounter !== shown) setShown(encounter)
  return (
    <Sheet opened={encounter !== null} onClose={onClose} title="Corregir la visita">
      {shown && (
        <AmendForm
          key={shown.id}
          patientId={patientId}
          encounter={shown}
          draft={drafts[shown.id] ?? { content: toDraftContent(shown), reason: '', baseNumber: shown.amendments.length }}
          onDraft={(update) =>
            setDrafts((all) => ({
              ...all,
              [shown.id]: update?.(all[shown.id] ?? { content: toDraftContent(shown), reason: '', baseNumber: shown.amendments.length }),
            }))
          }
          onDone={onClose}
        />
      )}
    </Sheet>
  )
}

interface AmendFormProps {
  patientId: string
  encounter: EncounterView
  draft: AmendDraft
  onDraft: (update: ((current: AmendDraft) => AmendDraft) | null) => void
  onDone: () => void
}

function AmendForm({ patientId, encounter, draft, onDraft, onDone }: AmendFormProps) {
  const { organization } = useOrganization()
  const save = useAmendEncounter(patientId)
  const idempotencyKey = useRef(newId())
  const [problems, setProblems] = useState<Record<string, string>>({})
  const locked = isApiError(save.error, 'network')
  const edit = (update: (current: AmendDraft) => AmendDraft) => {
    setProblems({})
    if (save.error) save.reset()
    onDraft(update)
  }
  const finish = () => {
    onDraft(null)
    onDone()
  }
  const submit = () => {
    const found = { ...checkContent(draft.content).problems, ...(!draft.reason.trim() && { amendment: 'Escribí por qué se corrige' }) }
    setProblems(found)
    if (Object.keys(found).length) return
    save.mutate({ id: encounter.id, body: draft, idempotencyKey: idempotencyKey.current }, {
      onSuccess: () => {
        finish()
        notifications.show({ color: 'success', message: 'Corrección guardada. El original se conserva.' })
      },
    })
  }
  return (
    <>
      <Text c="dimmed">{formatHistoryInstant(encounter.occurredAt, organization.timezone)}. Lo que se escribió al cerrar queda guardado.</Text>
      <Fields disabled={locked || save.isPending}>
        <TextInput
          label="Por qué se corrige"
          placeholder="Por ejemplo, faltó anotar una zona"
          value={draft.reason}
          onChange={(e) => {
            const reason = e.currentTarget.value
            edit((d) => ({ ...d, reason }))
          }}
          error={problems.amendment}
          maxLength={300}
          autoComplete="off"
        />
        <EncounterFields value={draft.content} problems={problems} onChange={(update) => edit((d) => ({ ...d, content: update(d.content) }))} />
      </Fields>
      {Object.keys(problems).length > 0 && (
        <Text c="danger" size="sm" role="alert">Revisá los datos marcados.</Text>
      )}
      {save.error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : 'Todavía no está guardado'}>
          {locked ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardada, no se va a duplicar.' : isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button size="lg" loading={save.isPending} onClick={submit}>
          {locked ? 'Reintentar' : 'Guardar corrección'}
        </Button>
        <Button variant="subtle" onClick={finish}>
          Volver sin corregir
        </Button>
      </SheetFooter>
    </>
  )
}
