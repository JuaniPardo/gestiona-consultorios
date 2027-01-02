import { Hono } from 'hono'
import { HttpProblem } from '@/core/http/problem'
import { followUpActionSchema } from '@/modules/followups/schemas'
import type { Assignee } from '@/modules/followups/types'
import { listAssignees, listFollowUps, lockFollowUp, saveFollowUp, usableAppointment } from '../followUps'
import { forOrganization, parseBody, type Deps, type Env } from '../http'

export function followUpRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()

  routes.get('/follow-ups', org('follow_ups.coordinate', (access) => listFollowUps(access, { pending: true })))

  routes.get('/follow-up-assignees', org('follow_ups.coordinate', async (access): Promise<Assignee[]> =>
    (await listAssignees(access)).map(({ userId, name, clinical }) => ({ userId, name, clinical })),
  ))

  routes.patch('/follow-ups/:id', org('follow_ups.coordinate', async (access, c) => {
    const input = await parseBody(c, followUpActionSchema)
    const row = await lockFollowUp(access, c.req.param('id') ?? '')
    // Reintento de un cambio que ya se aplicó: devolver lo guardado.
    const applied =
      input.action === 'resolve' ? row.status === 'resolved'
      : input.action === 'link' ? row.status === 'scheduled' && row.appointmentId === input.appointmentId
      : row.status === 'open' && row.reviewOn === input.reviewOn
    if (applied) return row
    if (row.version !== input.version) {
      throw new HttpProblem('version_mismatch', 'Este pendiente cambió mientras lo mirabas. Ya está actualizado.')
    }
    if (input.action === 'resolve') {
      await saveFollowUp(access, row.id, { status: 'resolved' })
    } else if (input.action === 'link') {
      const appointment = await usableAppointment(access, row.patientId, input.appointmentId)
      await saveFollowUp(access, row.id, { status: 'scheduled', appointmentId: appointment.id })
    } else {
      await saveFollowUp(access, row.id, { status: 'open', reviewOn: input.reviewOn })
    }
    return (await listFollowUps(access, { id: row.id }))[0]
  }))

  return routes
}
