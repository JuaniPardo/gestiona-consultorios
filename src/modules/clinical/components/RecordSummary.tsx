import { Button, Text } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { addDays, dayRange, formatRelativeDate, localDateOf, localTimeOf, today } from '@/core/time'
import { useBooking } from '@/modules/agenda/booking/BookingProvider'
import { useAppointments } from '@/modules/agenda/service'
import type { Patient } from '@/modules/patients/types'
import { useNow } from '@/shared/useNow'
import { isPending, KIND_LABELS } from '@/modules/followups/domain/followups'
import type { FollowUpView } from '@/modules/followups/types'
import { formatElapsed, formatHistoryDate, formatHistoryInstant } from '../domain/labels'
import type { ClinicalRecord, PlanStep } from '../types'
import classes from './clinical.module.css'
import { Facts } from './Facts'
import { Procedures } from './Procedures'

/** Responde en un vistazo qué se hizo la última vez y qué quedó pendiente. */
export function RecordSummary({
  record,
  patient,
  onOpenPlan,
}: {
  record: ClinicalRecord
  patient: Patient
  /** Si el plan no está a la vista, se resume acá y se ofrece abrirlo. */
  onOpenPlan?: () => void
}) {
  const { organization } = useOrganization()
  const tz = organization.timezone
  const last = record.encounters[0]
  const lastWithProcedure = record.encounters.find((e) => e.procedures.length)
  const steps = record.planRevisions.at(-1)?.steps ?? []

  return (
    <>
      <section className={classes.block}>
        <h2>La última vez</h2>
        {last ? (
          <>
            <Text c="dimmed" mb="sm">
              {formatHistoryInstant(last.occurredAt, tz)}, {formatElapsed(last.occurredAt, tz)}
            </Text>
            <div className={classes.surface}>
              <Facts
                items={[
                  ['Qué se hizo', <Procedures key="p" procedures={last.procedures} />],
                  ['Indicaciones', last.indications],
                  [
                    'Último procedimiento',
                    last !== lastWithProcedure &&
                      lastWithProcedure &&
                      `${lastWithProcedure.procedures.map((p) => p.name).join(', ')}, ${formatElapsed(lastWithProcedure.occurredAt, tz)}`,
                  ],
                ]}
              />
            </div>
          </>
        ) : (
          <Text c="dimmed">Todavía no hay visitas registradas.</Text>
        )}
      </section>

      <section className={classes.block}>
        <h2>Lo que sigue</h2>
        <NextAppointment patient={patient} followUp={record.followUps.find(isPending)} />
        <FollowUps followUps={record.followUps.filter(isPending)} />
        {onOpenPlan && (
          <>
            <Pending steps={steps} />
            <Button variant="default" mt="md" onClick={onOpenPlan}>
              Ver el plan
            </Button>
          </>
        )}
      </section>
    </>
  )
}

function FollowUps({ followUps }: { followUps: FollowUpView[] }) {
  const { organization } = useOrganization()
  if (!followUps.length) return null
  return (
    <div className={classes.surface} style={{ marginBottom: 8 }}>
      <Facts
        items={followUps.map((f) => [
          `${KIND_LABELS[f.kind]}, ${f.interrupted ? 'se cayó el turno' : `para el ${formatHistoryDate(f.reviewOn, organization.timezone).toLowerCase()}`}`,
          <span key={f.id}>{f.reason}</span>,
        ])}
      />
    </div>
  )
}

function Pending({ steps }: { steps: PlanStep[] }) {
  const agreed = steps.filter((s) => s.status === 'agreed')
  const discussed = steps.filter((s) => s.status === 'discussed')
  return (
    <div className={classes.surface}>
      <Facts
        items={[
          [
            'Acordado, falta hacer',
            agreed.length
              ? agreed.map((s) => <div key={s.id}>{s.timeframe ? `${s.title}, ${s.timeframe}` : s.title}</div>)
              : 'Nada pendiente en el plan.',
          ],
          ['Conversado, sin decidir', discussed.map((s) => s.title).join(', ')],
        ]}
      />
    </div>
  )
}

/** `followUp`: pendiente que queda resuelto al agendar desde acá. */
export function NextAppointment({ patient, followUp }: { patient: Patient; followUp?: FollowUpView }) {
  const { organization, can } = useOrganization()
  const { openBooking } = useBooking()
  const tz = organization.timezone
  const now = useNow()
  const from = today(tz)
  const { data, error } = useAppointments({ from: dayRange(from, tz).from, to: dayRange(addDays(from, 365), tz).from, patientId: patient.id })
  if (error) return <Text mb="sm">No pudimos consultar sus próximos turnos.</Text>
  if (!data) return <Text mb="sm" c="dimmed">Buscando su próximo turno…</Text>
  const next = data.find((a) => a.end > now && (a.attention === 'scheduled' || a.attention === 'waiting'))
  return (
    <div className={classes.next}>
      <Text>
        {next
          ? `Próximo turno: ${formatRelativeDate(localDateOf(next.start, tz), tz)}, ${localTimeOf(next.start, tz)}${next.serviceName ? `, ${next.serviceName}` : ''}`
          : 'No tiene ningún turno agendado.'}
      </Text>
      {can('appointments.write') && (
        <Button
          variant="light"
          onClick={() => {
            const { id, firstName, lastName, phone } = patient
            openBooking({ patient: { id, firstName, lastName, phone }, followUpId: followUp?.id })
          }}
        >
          Agendar
        </Button>
      )}
    </div>
  )
}
