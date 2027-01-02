import { describe, expect, it } from 'vitest'
import type { Patient } from '../types'
import { findDuplicates, searchPatients } from './search'

const patient = (id: string, firstName: string, lastName?: string, phone?: string): Patient => ({
  id, organizationId: 'o', firstName, lastName, phone, createdAt: '', updatedAt: '', version: 1,
})
const all = [
  patient('1', 'María', 'Fernández', '+591 50123456'),
  patient('2', 'María', 'Fernández', '+591 50689071'),
  patient('3', 'María José', 'Arce', '+591 50314420'),
  patient('4', 'Lucía', 'Salinas', '+591 50236644'),
  patient('5', 'Julia', 'Salinas', '+591 50236644'),
  patient('6', 'Ana'),
]
const ids = (q: string) => searchPatients(all, q).map((p) => p.id)

describe('búsqueda de pacientes', () => {
  it('ignora tildes y mayúsculas', () => expect(ids('MARIA fern')).toEqual(['1', '2']))
  it('encuentra por apellido', () => expect(ids('salinas')).toEqual(['5', '4']))
  it.each(['50123456', '+591 5012 3456', '00591 50123456', '3456'])('encuentra por teléfono: %s', (q) =>
    expect(ids(q)).toEqual(['1']))
  it('devuelve las dos personas que comparten teléfono', () => expect(ids('50236644').sort()).toEqual(['4', '5']))
  it('no inventa resultados', () => expect(ids('zzz')).toEqual([]))
})

describe('posibles duplicados', () => {
  it('avisa por teléfono aunque el formato cambie', () =>
    expect(findDuplicates(all, { firstName: 'Otra', phone: '5012-3456' })).toMatchObject([
      { patient: { id: '1' }, reason: 'same_phone' },
    ]))
  it('no avisa solo por el nombre de pila', () => expect(findDuplicates(all, { firstName: 'Ana' })).toEqual([]))
})
