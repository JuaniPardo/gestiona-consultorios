import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, expect, inject, test } from 'vitest'
import { localSubject } from '../src/auth/local'
import { migrate } from '../src/migrate'
import { addPhotos, seed } from '../src/seed'
import { admin, storage } from './harness'

// Base propia: los ejemplos solo se cargan en una vacía.
const name = `corvera_fotos_${randomUUID().slice(0, 8)}`
const url = new URL(inject('adminUrl'))
url.pathname = `/${name}`
let db: pg.Client

beforeAll(async () => {
  await admin.query(`CREATE DATABASE ${name}`)
  await migrate(url.toString())
  db = new pg.Client({ connectionString: url.toString() })
  await db.connect()
}, 60_000)
afterAll(async () => {
  await db.end()
  await admin.query(`DROP DATABASE ${name} WITH (FORCE)`)
})

test('una base cargada sin almacenamiento recibe después sus fotos, una sola vez', async () => {
  await expect(addPhotos(url.toString(), storage)).rejects.toThrow('no es la de ejemplo')
  await seed(url.toString(), localSubject)
  const decisions = async () => (await db.query('SELECT id FROM clinical.image_use_decisions ORDER BY id')).rows
  const before = await decisions()

  expect(await addPhotos(url.toString(), storage)).toBe(12)
  expect(await addPhotos(url.toString(), storage)).toBe(0)

  const { rows } = await db.query(
    `SELECT f.*, e.occurred_at FROM clinical.photos f JOIN clinical.encounters e ON e.id = f.encounter_id`)
  expect(rows).toHaveLength(12)
  for (const row of rows) {
    expect(row.taken_at).toEqual(row.occurred_at)
    for (const file of ['original', 'miniatura']) {
      expect(await storage.get(`${row.organization_id}/${row.patient_id}/${row.id}/${file}`, 1_000_000)).toBeTruthy()
    }
  }
  expect(await decisions()).toEqual(before)
}, 60_000)
