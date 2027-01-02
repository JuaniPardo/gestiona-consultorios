import { HttpProblem } from '@/core/http/problem'
import type { PatientAvatar } from '@/modules/patients/types'
import type { Access } from './access'
import { isUuid } from './db'
import { audit } from './http'
import { toAvatar } from './images'
import { getPatient } from './patients'

/** Las que existan, todas en una consulta. Una foto reemplazada o de otra institución no viene. */
export async function loadAvatars({ db, organization }: Access, ids: string[]): Promise<PatientAvatar[]> {
  const { rows } = await db.query<{ id: string; image: Buffer }>(
    'SELECT id, image FROM patient_avatars WHERE organization_id = $1 AND id = ANY($2::uuid[])',
    [organization.id, ids.filter(isUuid)],
  )
  return rows.map((r) => ({ id: r.id, image: `data:image/webp;base64,${r.image.toString('base64')}` }))
}

/** Guarda solo la miniatura. La anterior se reemplaza, sin historial. */
export async function setAvatar(access: Access, patientId: string, base64: string) {
  await getPatient(access, patientId)
  const image = await toAvatar(Buffer.from(base64, 'base64'))
  if (!image) throw new HttpProblem('validation', 'Ese archivo no es una foto que podamos usar. Probá con otra.')
  await access.db.query(
    `INSERT INTO patient_avatars (organization_id, patient_id, image, updated_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (organization_id, patient_id) DO UPDATE
     SET id = EXCLUDED.id, image = EXCLUDED.image, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [access.organization.id, patientId, image, access.userId],
  )
  await audit(access, 'patients.avatar_set', { type: 'patient', id: patientId })
  return getPatient(access, patientId)
}

export async function removeAvatar(access: Access, patientId: string) {
  await getPatient(access, patientId)
  const { rowCount } = await access.db.query(
    'DELETE FROM patient_avatars WHERE organization_id = $1 AND patient_id = $2', [access.organization.id, patientId],
  )
  if (rowCount) await audit(access, 'patients.avatar_remove', { type: 'patient', id: patientId })
  return getPatient(access, patientId)
}
