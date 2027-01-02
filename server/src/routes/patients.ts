import { Hono } from 'hono'
import { z } from 'zod'
import { HttpProblem } from '@/core/http/problem'
import { avatarInputSchema, MAX_AVATARS, patientInputSchema } from '@/modules/patients/schemas'
import { searchSimilar } from '@/modules/reconciliation/domain/suggest'
import { loadAvatars, removeAvatar, setAvatar } from '../avatars'
import { createOnce, forOrganization, parseBody, type Deps, type Env } from '../http'
import { allPatients, duplicatesOf, findPatients, getPatient, insertPatient, listPatients, updatePatient } from '../patients'

const MAX_LIMIT = 200
const createSchema = patientInputSchema.extend({ acceptDuplicates: z.boolean().default(false) })
const updateSchema = patientInputSchema.extend({ version: z.number().int() })
const limitSchema = z.coerce.number().int().min(1).max(MAX_LIMIT).catch(20)

export function patientRoutes(deps: Deps) {
  const org = forOrganization(deps)
  const routes = new Hono<Env>()

  routes.get('/patients', org('patients.read', async (access, c) => {
    const q = (c.req.query('q') ?? '').slice(0, 200)
    const limit = limitSchema.parse(c.req.query('limit') ?? 20)
    if (!q.trim()) return listPatients(access, limit)
    const found = await findPatients(access, q)
    return { items: found.slice(0, limit), total: found.length }
  }))

  routes.get('/patients-similar', org('patients.read', async (access, c) =>
    searchSimilar(await allPatients(access), (c.req.query('q') ?? '').slice(0, 200)).slice(0, 5),
  ))

  routes.get('/patients/:id', org('patients.read', (access, c) => getPatient(access, c.req.param('id') ?? '')))

  routes.post('/patients', org('patients.write', async (access, c) => {
    const { acceptDuplicates, ...input } = await parseBody(c, createSchema)
    const id = await createOnce(access, c, async () => {
      const candidates = await duplicatesOf(access, input)
      if (candidates.length && !acceptDuplicates) {
        throw new HttpProblem('possible_duplicate', 'Ya hay una ficha parecida', { candidates })
      }
      return insertPatient(access, input)
    })
    return getPatient(access, id)
  }, 201))

  routes.patch('/patients/:id', org('patients.write', async (access, c) => {
    const { version, ...input } = await parseBody(c, updateSchema)
    return updatePatient(access, c.req.param('id') ?? '', version, input)
  }))

  // Aparte de la búsqueda, que así no espera a las imágenes.
  routes.get('/patient-avatars', org('patients.read', (access, c) =>
    loadAvatars(access, (c.req.query('ids') ?? '').split(',').slice(0, MAX_AVATARS))))

  routes.put('/patients/:id/avatar', org('patient_avatars.write', async (access, c) =>
    setAvatar(access, c.req.param('id') ?? '', (await parseBody(c, avatarInputSchema)).image)))

  routes.delete('/patients/:id/avatar', org('patient_avatars.write', (access, c) => removeAvatar(access, c.req.param('id') ?? '')))

  return routes
}
