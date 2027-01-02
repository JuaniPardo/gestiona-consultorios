import { http } from 'msw'
import { z } from 'zod'
import { newId } from '@/core/ids'
import { nowInstant } from '@/core/time'
import { findDuplicates, searchPatients } from '@/modules/patients/domain/search'
import { MAX_AVATARS, patientInputSchema } from '@/modules/patients/schemas'
import { patientName, type Patient } from '@/modules/patients/types'
import { db } from '../db'
import { drawAvatar, exampleAvatar } from '../seed/avatars'
import { authorize, createOnce, exclusive, HttpProblem, parseBody, respond, respondWrite } from './http'

const ofOrganization = (orgId: string) => db.patients.where('organizationId').equals(orgId).toArray()

/** Nunca devuelve un registro de otra institución, aunque se conozca su id. */
export async function findPatient(orgId: string, id: string): Promise<Patient> {
  const patient = await db.patients.get(id)
  if (!patient || patient.organizationId !== orgId) throw new HttpProblem('not_found', 'No encontramos esa ficha')
  return patient
}

const createSchema = patientInputSchema.extend({ acceptDuplicates: z.boolean().default(false) })
const updateSchema = patientInputSchema.extend({ version: z.number().int() })

async function saveAvatar(orgId: string, id: string, change: (current: Patient) => string | undefined): Promise<Patient> {
  const current = await findPatient(orgId, id)
  const next = { ...current, avatarId: change(current) }
  await db.patients.put(next)
  return next
}

export const patientHandlers = [
  http.get('*/api/v1/organizations/:orgId/patient-avatars', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'patients.read')
      const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',').slice(0, MAX_AVATARS)
      const current = new Set((await ofOrganization(organization.id)).map((p) => p.avatarId))
      return ids.filter((id) => id && current.has(id)).map(drawAvatar)
    }),
  ),

  http.put('*/api/v1/organizations/:orgId/patients/:id/avatar', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'patient_avatars.write')
      return exclusive(() =>
        saveAvatar(organization.id, String(params.id), ({ id, avatarId }) =>
          exampleAvatar(id, avatarId ? Number(avatarId.split('-')[2]) + 1 : 0)),
      )
    }),
  ),

  http.delete('*/api/v1/organizations/:orgId/patients/:id/avatar', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'patient_avatars.write')
      return exclusive(() => saveAvatar(organization.id, String(params.id), () => undefined))
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/patients', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'patients.read')
      const url = new URL(request.url)
      const q = url.searchParams.get('q') ?? ''
      const limit = Number(url.searchParams.get('limit') ?? 20)
      const all = await ofOrganization(organization.id)
      const found = q.trim()
        ? searchPatients(all, q)
        : all.sort((a, b) => patientName(a).localeCompare(patientName(b), 'es'))
      return { items: found.slice(0, limit), total: found.length }
    }),
  ),

  http.get('*/api/v1/organizations/:orgId/patients/:id', ({ request, params }) =>
    respond(async () => {
      const { organization } = await authorize(request, params.orgId, 'patients.read')
      return findPatient(organization.id, String(params.id))
    }),
  ),

  http.post('*/api/v1/organizations/:orgId/patients', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'patients.write')
      const { acceptDuplicates, ...input } = await parseBody(request, createSchema)
      return exclusive(() =>
        createOnce(organization.id, request, db.patients, async (): Promise<Patient> => {
          const candidates = findDuplicates(await ofOrganization(organization.id), input)
          if (candidates.length && !acceptDuplicates) {
            throw new HttpProblem('possible_duplicate', 'Ya hay una ficha parecida', { candidates })
          }
          const now = nowInstant()
          return {
            id: newId(), organizationId: organization.id, ...input, createdAt: now, updatedAt: now, version: 1,
          }
        }),
      )
    }, 201),
  ),

  http.patch('*/api/v1/organizations/:orgId/patients/:id', ({ request, params }) =>
    respondWrite(async () => {
      const { organization } = await authorize(request, params.orgId, 'patients.write')
      const { version, ...input } = await parseBody(request, updateSchema)
      return exclusive(async () => {
        const current = await findPatient(organization.id, String(params.id))
        // Reintento de un cambio que ya se aplicó: devolver lo guardado.
        const fields = Object.keys(patientInputSchema.shape) as (keyof typeof input)[]
        if (fields.every((field) => current[field] === input[field])) return current
        if (current.version !== version) {
          throw new HttpProblem('version_mismatch', 'La ficha cambió mientras la editabas', { current })
        }
        const next: Patient = { ...current, ...input, updatedAt: nowInstant(), version: version + 1 }
        await db.patients.put(next)
        return next
      })
    }),
  ),
]
