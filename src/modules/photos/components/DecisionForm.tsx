import { Alert, Button, NativeSelect, Radio, Stack, Text, TextInput, UnstyledButton } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useRef, useState, type FormEvent } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { today } from '@/core/time'
import { formatHistoryInstant } from '@/modules/clinical/domain/labels'
import { Fields } from '@/shared/Fields'
import { SheetFooter } from '@/shared/Sheet'
import { includesFuture } from '../domain/consent'
import { photoLabel, visitTitle } from '../domain/labels'
import { decisionSchema, type DecisionInput } from '../schemas'
import { useDecide } from '../service'
import type { DecisionKind, DecisionScope, DecisionUse, PhotoRecord } from '../types'
import { PhotoImage } from './PhotoImage'
import classes from './photos.module.css'

interface DecisionFormProps {
  use: DecisionUse
  patientId: string
  record: PhotoRecord
  onDone: () => void
}

/** Nada viene elegido: ni la decisión ni el alcance se dan por supuestos. */
export function DecisionForm({ use, patientId, record, onDone }: DecisionFormProps) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const isClinical = use === 'clinical_documentation'
  const canRevoke = record.decisions.some((d) => d.use === use && d.decision === 'granted')
  const [decision, setDecision] = useState<DecisionKind | null>(isClinical ? 'granted' : null)
  const [kind, setKind] = useState<DecisionScope['kind'] | null>(isClinical ? 'all' : null)
  const [encounterId, setEncounterId] = useState('')
  const [photoIds, setPhotoIds] = useState<string[]>([])
  const [evidence, setEvidence] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idempotencyKey = useRef(newId())
  const save = useDecide(patientId)
  const locked = isApiError(save.error, 'network')

  const withPhotos = record.visits.filter((v) => record.photos.some((p) => p.encounterId === v.id))
  const clear = (name: string) => setErrors((now) => ({ ...now, [name]: '' }))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const scope = kind === 'encounter' ? { kind, encounterId } : kind === 'photos' ? { kind, photoIds } : kind ? { kind } : undefined
    const input = { use, decision: decision ?? undefined, scope, evidence, expiresOn: decision === 'granted' ? expiresOn : '' }
    const result = decisionSchema.safeParse(input)
    const found: Record<string, string> = {}
    if (!result.success) {
      for (const issue of result.error.issues) found[String(issue.path[0])] ??= issue.message
    }
    // Los mensajes del alcance dependen de qué opción se eligió.
    if (!kind) found.scope = 'Elegí qué fotos incluye'
    else if (kind === 'encounter' && !encounterId) found.scope = 'Elegí la visita'
    else if (kind === 'photos' && !photoIds.length) found.scope = 'Elegí al menos una foto'
    setErrors(found)
    if (Object.keys(found).length) return
    save.mutate({ input: input as DecisionInput, idempotencyKey: idempotencyKey.current }, {
      onSuccess: () => {
        notifications.show({ message: isClinical ? 'Fundamento registrado' : 'Decisión registrada' })
        onDone()
      },
    })
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Fields disabled={locked || save.isPending}>
        {!isClinical && (
          <>
            <Radio.Group
              label="Qué decidió la paciente"
              value={decision ?? ''}
              error={errors.decision}
              onChange={(value) => {
                setDecision(value as DecisionKind)
                clear('decision')
              }}
            >
              <Stack gap="sm" mt="sm">
                <Radio value="granted" label="Autoriza este uso" />
                <Radio value="rejected" label="No lo autoriza" />
                {canRevoke && <Radio value="revoked" label="Retira la autorización que había dado" />}
              </Stack>
            </Radio.Group>
            <Radio.Group
              label="Para qué fotos"
              value={kind ?? ''}
              error={errors.scope}
              onChange={(value) => {
                setKind(value as DecisionScope['kind'])
                clear('scope')
              }}
            >
              <Stack gap="sm" mt="sm">
                <Radio value="all" label={includesFuture(decision ?? 'granted') ? 'Todas, también las próximas' : 'Todas las que hay hasta hoy'} />
                {withPhotos.length > 0 && <Radio value="encounter" label="Las de una visita" />}
                {record.photos.length > 0 && <Radio value="photos" label="Solo las que elija" />}
              </Stack>
            </Radio.Group>
            {kind === 'encounter' && (
              <NativeSelect
                label="Visita"
                value={encounterId}
                onChange={(e) => {
                  setEncounterId(e.currentTarget.value)
                  clear('scope')
                }}
                data={[
                  { value: '', label: 'Elegir visita' },
                  ...withPhotos.map((v) => ({ value: v.id, label: `${formatHistoryInstant(v.occurredAt, tz)}: ${visitTitle(v)}` })),
                ]}
              />
            )}
            {kind === 'photos' && (
              <ul className={classes.grid} aria-label="Fotos incluidas">
                {record.photos.map((photo) => {
                  const picked = photoIds.includes(photo.id)
                  const label = `${photoLabel(photo)}, ${formatHistoryInstant(photo.takenAt, tz).toLowerCase()}`
                  return (
                    <li key={photo.id}>
                      <UnstyledButton
                        className={classes.tile}
                        aria-pressed={picked}
                        aria-label={label}
                        onClick={() => {
                          setPhotoIds(picked ? photoIds.filter((id) => id !== photo.id) : [...photoIds, photo.id])
                          clear('scope')
                        }}
                      >
                        <div className={picked ? classes.picked : undefined} style={{ borderRadius: 10 }}>
                          <PhotoImage photo={photo} size="thumbnail" decorative />
                        </div>
                        <span>{picked ? `✓ Incluida. ${photoLabel(photo)}` : photoLabel(photo)}</span>
                      </UnstyledButton>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
        <TextInput
          label={isClinical ? 'Fundamento o consentimiento' : 'Respaldo'}
          description="Dónde consta: documento firmado, conversación en la consulta…"
          value={evidence}
          error={errors.evidence}
          onChange={(e) => {
            setEvidence(e.currentTarget.value)
            clear('evidence')
          }}
          autoComplete="off"
        />
        {!isClinical && decision === 'granted' && (
          <TextInput
            type="date"
            label="Vale hasta"
            description="Opcional. Sin fecha, vale hasta que la paciente la retire."
            min={today(tz)}
            value={expiresOn}
            error={errors.expiresOn}
            onChange={(e) => {
              setExpiresOn(e.currentTarget.value)
              clear('expiresOn')
            }}
          />
        )}
      </Fields>
      {decision !== null && decision !== 'granted' && (
        <Text size="sm">Las copias que ya se entregaron no se pueden retirar desde la app. Figuran en «Copias entregadas».</Text>
      )}
      {save.error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : 'Todavía no está guardado'}>
          {locked
            ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardado, no se va a duplicar.'
            : isApiError(save.error) ? save.error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      <SheetFooter>
        <Button type="submit" size="lg" loading={save.isPending}>
          {locked ? 'Reintentar' : 'Guardar'}
        </Button>
      </SheetFooter>
    </form>
  )
}
