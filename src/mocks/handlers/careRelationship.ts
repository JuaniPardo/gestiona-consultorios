import { hasPermission } from '@/core/auth/permissions'
import { db } from '../db'
import type { Access } from './http'

/** Relación asistencial: un turno propio no cancelado, una visita propia o una autorización explícita. */
export async function hasCareRelationship(orgId: string, patientId: string, professionalId: string): Promise<boolean> {
  const key = [orgId, patientId]
  const appointments = await db.appointments.where('[organizationId+patientId]').equals(key).toArray()
  if (appointments.some((a) => a.professionalId === professionalId && a.attention !== 'cancelled')) return true
  for (const table of [db.encounters, db.encounterDrafts, db.accessGrants]) {
    const rows: { professionalId: string }[] = await table.where('[organizationId+patientId]').equals(key).toArray()
    if (rows.some((row) => row.professionalId === professionalId)) return true
  }
  return false
}

export async function canReadRecord({ membership, organization }: Access, patientId: string): Promise<boolean> {
  return (
    membership.professionalId !== undefined &&
    hasPermission(membership.roles, 'clinical_records.read') &&
    hasCareRelationship(organization.id, patientId, membership.professionalId)
  )
}
