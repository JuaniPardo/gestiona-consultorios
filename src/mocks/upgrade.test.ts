import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { CORVERA } from './seed/corvera'

it('quien ya usaba la demo conserva lo que probó y sigue viendo la historia', async () => {
  const old = new Dexie('gestiona-consultorios-demo')
  old.version(5).stores({ organizations: 'id, slug', patients: 'id, organizationId', meta: 'key' })
  await old.table('organizations').add({ ...CORVERA, name: 'Consultorios Corvera', branding: { ...CORVERA.branding, assets: undefined }, modules: ['google_calendar', 'icloud_calendar'] })
  await old.table('patients').add({ id: 'propia', organizationId: CORVERA.id, firstName: 'Probada' })
  await old.table('meta').add({ key: 'seedVersion', value: 13 })
  old.close()

  const { db } = await import('./db')
  const { ensureSeeded } = await import('./seed')
  await ensureSeeded()
  expect((await db.organizations.get(CORVERA.id))?.modules).toEqual(expect.arrayContaining(['google_calendar', 'follow_ups', 'clinical']))
  expect(await db.organizations.get(CORVERA.id)).toMatchObject({ name: CORVERA.name, branding: CORVERA.branding })
  expect(await db.patients.toArray()).toMatchObject([{ firstName: 'Probada' }])
})
