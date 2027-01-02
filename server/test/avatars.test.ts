import sharp from 'sharp'
import { beforeAll, expect, it } from 'vitest'
import { addPatient, admin, appWithoutStorage, as, call, createOrganization, jpeg, type Client, type TestOrganization } from './harness'

let org: TestOrganization
let recepcion: Client
let ajena: Client
let token: string
const image = async () => (await jpeg(320)).toString('base64')
const newPatient = async () => (await addPatient(org, token, { firstName: 'Ana', acceptDuplicates: true })).id

beforeAll(async () => {
  org = await createOrganization('Corvera')
  const member = await org.member('recepcion', ['RECEPTIONIST'])
  token = member.token
  recepcion = as(org, member)
  const other = await createOrganization('Otra')
  ajena = as(other, await other.member('titular', ['OWNER']))
})

it('recepción la pone, la ve, la cambia y la quita', async () => {
  const id = await newPatient()
  const first = (await recepcion.put(`/patients/${id}/avatar`, { image: await image() })).body
  // La ficha que otra persona está editando sigue vigente.
  expect(first).toMatchObject({ id, version: 1, avatarId: expect.any(String) })
  expect((await recepcion.get('/patients?q=ana')).body.items).toContainEqual(expect.objectContaining({ id, avatarId: first.avatarId }))

  const [loaded] = (await recepcion.get(`/patient-avatars?ids=${first.avatarId},no-es-un-id`)).body
  const bytes = Buffer.from(loaded.image.split(',')[1], 'base64')
  const metadata = await sharp(bytes).metadata()
  expect(metadata).toMatchObject({ format: 'webp', width: 160, height: 160 })
  // Ni el lugar ni el modelo del teléfono.
  expect(metadata.exif).toBeUndefined()

  const second = (await recepcion.put(`/patients/${id}/avatar`, { image: await image() })).body
  expect(second.avatarId).not.toBe(first.avatarId)
  expect((await recepcion.get(`/patient-avatars?ids=${first.avatarId}`)).body).toEqual([])
  // Guardar los datos no la pierde.
  expect((await recepcion.patch(`/patients/${id}`, { version: 1, firstName: 'Ana', lastName: 'Paz' })).body.avatarId).toBe(second.avatarId)

  expect((await recepcion.delete(`/patients/${id}/avatar`)).body).not.toHaveProperty('avatarId')
  expect((await recepcion.get(`/patient-avatars?ids=${second.avatarId}`)).body).toEqual([])
  const { rows } = await admin.query('SELECT action, changes FROM audit_events WHERE resource_id = $1 ORDER BY id', [id])
  expect(rows.map((r) => r.action)).toEqual(['patients.create', 'patients.avatar_set', 'patients.avatar_set', 'patients.update', 'patients.avatar_remove'])
})

it('otra institución no la ve ni la cambia, y sin ingreso no se entrega', async () => {
  const id = await newPatient()
  const { avatarId } = (await recepcion.put(`/patients/${id}/avatar`, { image: await image() })).body
  expect((await ajena.get(`/patient-avatars?ids=${avatarId}`)).body).toEqual([])
  expect((await ajena.put(`/patients/${id}/avatar`, { image: await image() })).status).toBe(404)
  expect((await ajena.delete(`/patients/${id}/avatar`)).status).toBe(404)
  expect((await call('GET', org.path(`/patient-avatars?ids=${avatarId}`))).status).toBe(401)
  expect((await recepcion.get(`/patients/${id}`)).body.avatarId).toBe(avatarId)
})

it('rechaza lo que no es una foto', async () => {
  const id = await newPatient()
  for (const bad of ['', 'no es base64', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'), 'A'.repeat(200_004)]) {
    expect((await recepcion.put(`/patients/${id}/avatar`, { image: bad })).status).toBe(422)
  }
})

it('no depende del almacenamiento de las fotos clínicas', async () => {
  const id = await newPatient()
  const response = await appWithoutStorage.request(`/api/v1${org.path(`/patients/${id}/avatar`)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-prueba-ip': '10.0.0.1' },
    body: JSON.stringify({ image: await image() }),
  })
  expect(response.status).toBe(200)
})
