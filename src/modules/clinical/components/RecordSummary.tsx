import { Button, Text } from '@mantine/core'
import { useOrganization } from '@/core/auth/SessionProvider'
import { addDays, dayRange, formatRelativeDate, localDateOf, localTimeOf, today } from '@/core/time'
import { useBooking } from '@/modules/agenda/booking/BookingProvider'
import { useAppointments } from '@/modules/agenda/service'
import type { Patient } from '@/modules/patients/types'
import { useNow } from '@/shared/useNow'
import { formatElapsed, formatHistoryInstant } from '../domain/labels'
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
        <NextAppointment patient={patient} />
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

export function NextAppointment({ patient }: { patient: Patient }) {
  const { organization, can } = useOrganization()
  const { openBooking } = useBooking()
  const tz = organization.timezone
  const now = useNow()
  const from = today(tz)
  const { data, error } = useAppointments({ from: dayRange(from, tz).from, to: dayRange(addDays(from, 365), tz).from, patientId: patient.id })
  if (error) return <Text mb="sm">No pudimos consultar sus próximos turnos.</Text>
  if (!data) return <Text mb="sm" c="dimmed">Buscando su próximo turno…</Text>
  const next = data.find((a) => a.end > now && a.attention !== 'attended' && a.attention !== 'no_show')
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
            openBooking({ patient: { id, firstName, lastName, phone } })
          }}
        >
          Agendar
        </Button>
      )}
    </div>
  )
}
