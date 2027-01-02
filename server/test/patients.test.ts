import { beforeAll, describe, expect, it } from 'vitest'
import { addPatient, call, createOrganization, newKey, type Member, type TestOrganization } from './harness'

let org: TestOrganization
let recepcion: Member

beforeAll(async () => {
  org = await createOrganization('Corvera')
  recepcion = await org.member('recepcion', ['RECEPTIONIST'])
  for (const p of [
    { firstName: 'María', lastName: 'Fernández', phone: '+591 50123456' },
    { firstName: 'María', lastName: 'Flores', phone: '50778812' },
    { firstName: 'Ana', lastName: 'Ñúñez' },
    { firstName: 'Cien%', lastName: 'Raro_' },
  ]) await addPatient(org, recepcion.token, p)
})

const search = async (q: string): Promise<string[]> =>
  (await call('GET', org.path(`/patients?q=${encodeURIComponent(q)}`), { token: recepcion.token })).body.items
    .map((p: { firstName: string; lastName?: string }) => `${p.firstName} ${p.lastName}`)

describe('buscar', () => {
  it.each([
    ['FERNANDEZ', ['María Fernández']],
    ['ma fer', ['María Fernández']],
    ['maria', ['María Fernández', 'María Flores']],
    ['nunez', ['Ana Ñúñez']],
    ['5012', ['María Fernández']],
    ['+591 5077 8812', ['María Flores']],
    ['cien%', ['Cien% Raro_']],
    ['ma%a', []],
    ['zzz', []],
    ["'; DROP TABLE patients; --", []],
  ])('%s', async (q, expected) => expect(await search(q)).toEqual(expected))

  it('sin búsqueda lista en orden alfabético y cuenta el total', async () => {
    const { body } = await call('GET', org.path('/patients?limit=2'), { token: recepcion.token })
    expect([body.items.map((p: { firstName: string }) => p.firstName), body.total]).toEqual([['Ana', 'Cien%'], 4])
  })

  it('encuentra parecidos mal escritos', async () => {
    const { body } = await call('GET', org.path('/patients-similar?q=fernandes'), { token: recepcion.token })
    expect(body.map((p: { lastName: string }) => p.lastName)).toEqual(['Fernández'])
  })
})

describe('guardar', () => {
  it('avisa por teléfono o nombre repetido, y deja seguir con la misma clave', async () => {
    const key = newKey()
    const create = (extra = {}) =>
      call('POST', org.path('/patients'), { token: recepcion.token, key, body: { firstName: 'Mariana', phone: '5012-3456', ...extra } })
    const warned = await create()
    expect([warned.status, warned.body.details.candidates[0].reason]).toEqual([409, 'same_phone'])
    const created = await create({ acceptDuplicates: true })
    expect(created.status).toBe(201)
    expect((await create({ acceptDuplicates: true })).body.id).toBe(created.body.id)
    const sameName = await call('POST', org.path('/patients'), { token: recepcion.token, key: newKey(), body: { firstName: 'maria', lastName: 'FLORES' } })
    expect(sameName.body.details.candidates[0].reason).toBe('same_name')
  })

  it('no pisa cambios ajenos y lo ausente se borra', async () => {
    const p = await addPatient(org, recepcion.token, { firstName: 'Lucía', email: 'lucia@prueba.test' })
    const save = (body: object) => call('PATCH', org.path(`/patients/${p.id}`), { token: recepcion.token, body })
    const saved = await save({ version: 1, firstName: 'Lucía', lastName: 'Paz' })
    expect(saved.body).toMatchObject({ lastName: 'Paz', version: 2 })
    expect(saved.body).not.toHaveProperty('email')
    expect((await save({ version: 1, firstName: 'Lucía', lastName: 'Paz' })).body.version).toBe(2)
    expect((await save({ version: 1, firstName: 'Otra' })).status).toBe(412)
  })

  it('valida y señala el campo', async () => {
    const reply = await call('POST', org.path('/patients'), { token: recepcion.token, key: newKey(), body: { firstName: ' ', phone: '12' } })
    expect([reply.status, Object.keys(reply.body.details.fields).sort()]).toEqual([422, ['firstName', 'phone']])
  })
})
