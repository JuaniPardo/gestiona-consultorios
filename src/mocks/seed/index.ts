import { nowInstant, today } from '@/core/time'
import { db } from '../db'
import { buildSeed } from './build'
import { addClinicalData } from './clinical'
import { CORVERA } from './corvera'
import { buildGoogleEvents } from './google'
import { buildPhotoSeed } from './photos'

/** Subir al cambiar los datos de ejemplo: cada navegador los regenera al abrir. */
const SEED_VERSION = 13

export async function resetDemo(): Promise<void> {
  const now = nowInstant()
  const data = addClinicalData(buildSeed(today(CORVERA.timezone), now), today(CORVERA.timezone), now)
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
    await db.organizations.add(CORVERA)
    await db.users.bulkAdd(data.users)
    await db.memberships.bulkAdd(data.memberships)
    await db.professionals.bulkAdd(data.professionals)
    await db.services.bulkAdd(data.services)
    await db.patients.bulkAdd(data.patients)
    await db.appointments.bulkAdd(data.appointments)
    await db.calendarSources.bulkAdd(data.calendarSources)
    await db.calendarEvents.bulkAdd(data.calendarEvents)
    await db.encounters.bulkAdd(data.encounters)
    await db.initialSummaries.bulkAdd(data.initialSummaries)
    await db.clinicalAlerts.bulkAdd(data.clinicalAlerts)
    await db.planRevisions.bulkAdd(data.planRevisions)
    await db.procedureTemplates.bulkAdd(data.procedureTemplates)
    await db.followUps.bulkAdd(data.followUps)
    const photoSeed = buildPhotoSeed(data)
    await db.photos.bulkAdd(photoSeed.photos)
    await db.photoFiles.bulkAdd(photoSeed.photoFiles)
    await db.imageDecisions.bulkAdd(photoSeed.imageDecisions)
    await db.googleEvents.bulkAdd(buildGoogleEvents(data, CORVERA))
    await db.meta.add({ key: 'seedVersion', value: SEED_VERSION })
  })
}

let ready: Promise<void> | undefined

/** Carga los datos la primera vez. Después conserva lo que se haya probado. */
export function ensureSeeded(): Promise<void> {
  ready ??= db.meta
    .get('seedVersion')
    .then((row) => (row?.value === SEED_VERSION ? undefined : resetDemo()))
    .catch((error: unknown) => {
      ready = undefined
      throw error
    })
  return ready
}
