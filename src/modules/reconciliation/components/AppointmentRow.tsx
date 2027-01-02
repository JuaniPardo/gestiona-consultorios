import { Alert, Button, Group, Text } from '@mantine/core'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { localTimeOf } from '@/core/time'
import { GoogleReviewNotice } from '@/modules/agenda/components/GoogleReviewNotice'
import type { Service } from '@/modules/catalog/types'
import { PatientForm } from '@/modules/patients/components/PatientForm'
import { patientFromQuery } from '@/modules/patients/components/PatientMatches'
import { patientName } from '@/modules/patients/types'
import type { PatientOption, ReconciliationAppointment, SameDayDetails } from '../types'
import { focusInView } from '@/shared/focusInView'
import { PatientCombobox } from './PatientCombobox'
import classes from './table.module.css'
import { ServiceSelect } from './ServiceSelect'

/** Lo elegido en la fila y todavía sin guardar. */
export interface RowDraft {
  patient?: PatientOption
  /** Paciente que tenía el turno al elegir. Si después cambió, lo elegido ya no vale. */
  overPatientId?: string | null
  serviceId?: string
}

interface AppointmentRowProps {
  appointment: ReconciliationAppointment
  services: Service[]
  draft: RowDraft
  onDraft: (draft: RowDraft) => void
  isSaving: boolean
  error: unknown
  onSave: (choice: { patient: PatientOption; serviceId?: string; acceptSameDay?: boolean }) => void
  onUndo: () => void
  /** Es el mismo turno anotado dos veces: cancelar este y conservar el otro. */
  onDiscard: () => void
  onDismissError: () => void
  onShowGoogle?: () => void
  onUnclassify?: () => void
}

export function AppointmentRow(props: AppointmentRowProps) {
  const { appointment: a, services, onDraft, isSaving, error, onSave, onUndo } = props
  const { patient: chosen, overPatientId, ...rest } = props.draft
  const draft: RowDraft = chosen && overPatientId === (a.patientId ?? null) ? props.draft : rest
  const { timezone } = useOrganization().organization
  const row = useRef<HTMLTableRowElement>(null)
  const [creating, setCreating] = useState<string | null>(null)
  const time = localTimeOf(a.start, timezone)
  const name = `${time}, ${a.originalText || 'sin texto'}`
  const done = a.completeness === 'complete'

  const focus = (selector: string) => focusInView(row.current?.querySelector<HTMLElement>(selector))

  const { suggestion } = a
  const patient = draft.patient ?? a.patient ?? suggestion.patient ?? null
  const serviceId = draft.serviceId ?? a.serviceId ?? suggestion.serviceId ?? null
  const patientIsSuggested = !draft.patient && !a.patient && patient !== null
  const serviceIsSuggested = !draft.serviceId && !a.serviceId && serviceId !== null

  // Seguir por lo que falta, sin soltar el teclado. Espera a que la fila muestre lo elegido.
  const focusNext = useRef(false)
  useEffect(() => {
    if (!focusNext.current) return
    focusNext.current = false
    focus(!patient ? '[data-patient-input]' : !serviceId ? '[data-service-input]' : '[data-save]')
  })
  const choosePatient = (next: PatientOption) => {
    focusNext.current = true
    onDraft({ ...draft, patient: next, overPatientId: a.patientId ?? null })
  }
  const chooseService = (next: string) => {
    focusNext.current = true
    onDraft({ ...draft, serviceId: next })
  }

  const sameDay = isApiError(error, 'possible_duplicate') ? (error.details as SameDayDetails).appointments : null

  let action: ReactNode
  if (!patient) {
    action = (
      <Button variant="default" onClick={() => focus('[data-patient-input]')}>
        Elegir paciente
      </Button>
    )
  } else if (serviceId) {
    action = (
      <Button data-save loading={isSaving} onClick={() => onSave({ patient, serviceId })}>
        {patientIsSuggested && serviceIsSuggested ? 'Validar ambos' : 'Validar'}
      </Button>
    )
  } else if (a.patient?.id === patient.id) {
    action = (
      <Button variant="default" onClick={() => focus('[data-service-input]')}>
        Elegir servicio
      </Button>
    )
  } else {
    action = (
      <Button data-save variant="default" loading={isSaving} onClick={() => onSave({ patient })}>
        Guardar sin servicio
      </Button>
    )
  }

  const patientDescription = patientIsSuggested
    ? 'Sugerida por el texto'
    : !patient && suggestion.candidateCount > 1
      ? `${suggestion.candidateCount} coincidencias, elegí una`
      : undefined

  return (
    <>
      <tr ref={row} data-row={a.id} data-pending={!done || undefined} className={classes.row}>
        <th scope="row" className={classes.time}>
          {time}
          <small>{localTimeOf(a.end, timezone)}</small>
        </th>
        <td className={classes.original}>
          {a.originalText || <Text c="dimmed">Sin texto</Text>}
          {a.convertedFromEventId && props.onUnclassify && !a.patient && (
            <button type="button" className={classes.link} onClick={props.onUnclassify}>
              No es un turno
            </button>
          )}
        </td>
        {done && a.patient ? (
          <>
            <td className={classes.fixed}>{patientName(a.patient)}</td>
            <td className={classes.fixed}>{a.serviceName}</td>
            <td className={classes.action}>
              <div className={classes.done}>
                <span role="status">
                  <strong>Completo</strong>
                  {a.sync && <small>{a.sync === 'pending' ? 'Enviando…' : a.sync === 'synced' ? 'Google al día' : 'Revisar Google'}</small>}
                </span>
                {props.onShowGoogle && (
                  <Button variant="subtle" px="sm" onClick={props.onShowGoogle} aria-label={`Ver en Google: ${name}`}>
                    Ver en Google
                  </Button>
                )}
                <Button data-undo variant="subtle" px="sm" loading={isSaving} onClick={onUndo} aria-label={`Deshacer: ${name}`}>
                  Deshacer
                </Button>
              </div>
            </td>
          </>
        ) : (
          <>
            <td>
              <PatientCombobox
                label={`Paciente de ${name}`}
                value={patient}
                initialQuery={suggestion.patientQuery || suggestion.phone || ''}
                placeholder="Nombre o teléfono"
                description={patientDescription}
                onChange={choosePatient}
                onCreate={setCreating}
              />
            </td>
            <td>
              <ServiceSelect
                label={`Servicio de ${name}`}
                services={services}
                value={serviceId}
                description={[serviceIsSuggested && 'Sugerido por el texto', !draft.serviceId && !a.serviceId && suggestion.hint].filter(Boolean).join('. ') || undefined}
                onChange={chooseService}
              />
            </td>
            <td className={classes.action}>{action}</td>
          </>
        )}
      </tr>

      {(a.googleReview || a.overlaps) && (
        <tr className={classes.detail}>
          <td colSpan={5}>
            <GoogleReviewNotice appointment={a} />
          </td>
        </tr>
      )}

      {creating !== null && (
        <tr className={classes.detail}>
          <td colSpan={5}>
            <section className={classes.create} aria-label="Nueva paciente">
              <PatientForm
                initial={{
                  ...patientFromQuery(creating),
                  ...(suggestion.phone && { phone: suggestion.phone }),
                }}
                onDone={(created) => {
                  setCreating(null)
                  choosePatient(created)
                }}
                onCancel={() => {
                  focusNext.current = true
                  setCreating(null)
                }}
              />
            </section>
          </td>
        </tr>
      )}

      {Boolean(error) && !(done && !isApiError(error, 'validation')) && (
        <tr className={classes.detail}>
          <td colSpan={5}>
            {sameDay && patient ? (
              <Alert color="warning" role="alert" title={`${patientName(patient)} ya tiene turno ese día`}>
                <ul className={classes.others}>
                  {sameDay.map((other) => (
                    <li key={other.id}>
                      {localTimeOf(other.start, timezone)}, {other.serviceName ?? (other.originalText || 'sin servicio')}
                    </li>
                  ))}
                </ul>
                <Group gap="sm">
                  <Button
                    loading={isSaving}
                    onClick={() => onSave({ patient, serviceId: serviceId ?? undefined, acceptSameDay: true })}
                  >
                    Mantener ambos
                  </Button>
                  <Button variant="default" onClick={props.onDiscard}>
                    Es el mismo, cancelar el de las {time}
                  </Button>
                  <Button variant="subtle" onClick={props.onDismissError}>
                    Volver
                  </Button>
                </Group>
              </Alert>
            ) : (
              <Alert color="danger" role="alert" title="Esta fila no está guardada">
                {isApiError(error, 'version_mismatch')
                  ? 'Alguien cambió este turno mientras lo completabas. Ya ves la versión nueva: revisala y validá otra vez.'
                  : isApiError(error)
                    ? error.message
                    : 'Algo falló. Probá de nuevo.'}
              </Alert>
            )}
          </td>
        </tr>
      )}
    </>
  )
}
