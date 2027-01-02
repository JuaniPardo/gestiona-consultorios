import { HttpProblem } from '@/core/http/problem'
import { normalizePhone, normalizeText } from '@/core/text'
import { findDuplicates, searchPatients } from '@/modules/patients/domain/search'
import type { patientInputSchema } from '@/modules/patients/schemas'
import { patientName, type DuplicateCandidate, type Patient } from '@/modules/patients/types'
import type { z } from 'zod'
import type { Access } from './access'
import { isUuid } from './db'
import { audit, diff } from './http'

type PatientData = z.output<typeof patientInputSchema>

interface PatientRow {
  id: string
  organization_id: string
  first_name: string
  last_name: string | null
  phone: string | null
  email: string | null
  admin_note: string | null
  avatar_id: string | null
  version: number
  created_at: Date
  updated_at: Date
}

const COLUMNS = `id, organization_id, first_name, last_name, phone, email, admin_note, version, created_at, updated_at,
  (SELECT a.id FROM patient_avatars a WHERE a.organization_id = patients.organization_id AND a.patient_id = patients.id) AS avatar_id`
const FIELDS = ['firstName', 'lastName', 'phone', 'email', 'administrativeNote'] as const

const toPatient = (r: PatientRow): Patient => ({
  id: r.id,
  organizationId: r.organization_id,
  firstName: r.first_name,
  lastName: r.last_name ?? undefined,
  phone: r.phone ?? undefined,
  email: r.email ?? undefined,
  administrativeNote: r.admin_note ?? undefined,
  avatarId: r.avatar_id ?? undefined,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  version: r.version,
})

const values = (p: PatientData) => [
  p.firstName, p.lastName ?? null, p.phone ?? null, p.email ?? null, p.administrativeNote ?? null,
]

async function select({ db, organization }: Access, where = 'true', params: unknown[] = []): Promise<Patient[]> {
  const { rows } = await db.query<PatientRow>(
    `SELECT ${COLUMNS} FROM patients WHERE organization_id = $1 AND archived_at IS NULL AND (${where})`,
    [organization.id, ...params],
  )
  return rows.map(toPatient)
}

/** Todas las fichas administrativas. Para interpretar textos, que compara contra todas. */
export const allPatients = (access: Access) => select(access)

const likeEscape = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/** La base acerca candidatas y `searchPatients` decide y ordena, igual que en la demo. */
export async function findPatients(access: Access, query: string): Promise<Patient[]> {
  const digits = /^[\d\s+()\-.]+$/.test(query.trim()) ? normalizePhone(query) : ''
  if (digits) return searchPatients(await select(access, 'phone_digits LIKE $2', [`%${digits}%`]), query)
  const terms = normalizeText(query).split(' ').filter(Boolean).slice(0, 8)
  if (!terms.length) return []
  const where = terms.map((_, i) => `search_name LIKE '%' || normalize_text($${i + 2}) || '%'`).join(' AND ')
  return searchPatients(await select(access, where, terms.map(likeEscape)), query)
}

export async function listPatients({ db, organization }: Access, limit: number) {
  const { rows } = await db.query<PatientRow & { total: string }>(
    `SELECT ${COLUMNS}, count(*) OVER () AS total FROM patients WHERE organization_id = $1 AND archived_at IS NULL
     ORDER BY search_name COLLATE "C", id LIMIT $2`,
    [organization.id, limit],
  )
  return { items: rows.map(toPatient), total: Number(rows[0]?.total ?? 0) }
}

const notFound = () => new HttpProblem('not_found', 'No encontramos esa ficha')

/** Nunca devuelve un registro de otra institución, aunque se conozca su id. */
export async function getPatient(access: Access, id: string): Promise<Patient> {
  const patient = isUuid(id) ? (await select(access, 'id = $2', [id]))[0] : undefined
  if (!patient) throw notFound()
  return patient
}

export async function duplicatesOf(access: Access, input: PatientData): Promise<DuplicateCandidate[]> {
  const phone = input.phone ? normalizePhone(input.phone) : ''
  const candidates = await select(
    access,
    `search_name = normalize_text($2) OR ($3 <> '' AND phone_digits LIKE '%' || $3)`,
    [patientName(input), phone],
  )
  return findDuplicates(candidates, input)
}

export async function insertPatient(access: Access, input: PatientData): Promise<string> {
  const { rows } = await access.db.query<PatientRow>(
    `INSERT INTO patients (organization_id, first_name, last_name, phone, email, admin_note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
    [access.organization.id, ...values(input), access.userId],
  )
  const saved = toPatient(rows[0]!)
  await audit(access, 'patients.create', { type: 'patient', id: saved.id }, diff({} as Patient, saved, FIELDS))
  return saved.id
}

export async function updatePatient(access: Access, id: string, version: number, input: PatientData): Promise<Patient> {
  const { rows } = isUuid(id)
    ? await access.db.query<PatientRow>(
        `SELECT ${COLUMNS} FROM patients WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL FOR UPDATE`,
        [access.organization.id, id],
      )
    : { rows: [] }
  if (!rows[0]) throw notFound()
  const current = toPatient(rows[0])
  // Reintento de un cambio que ya se aplicó: devolver lo guardado.
  if (FIELDS.every((field) => current[field] === input[field])) return current
  if (current.version !== version) {
    throw new HttpProblem('version_mismatch', 'La ficha cambió mientras la editabas', { current })
  }
  const updated = await access.db.query<PatientRow>(
    `UPDATE patients SET first_name = $3, last_name = $4, phone = $5, email = $6, admin_note = $7
     WHERE organization_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [access.organization.id, id, ...values(input)],
  )
  const saved = toPatient(updated.rows[0]!)
  await audit(access, 'patients.update', { type: 'patient', id }, diff(current, saved, FIELDS))
  return saved
}
