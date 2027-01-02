import { expect, it } from 'vitest'
import { formatMoney, parseMoney } from './money'

it.each([
  ['150', 15_000], [' 150 ', 15_000], ['100,5', 10_050], ['100.50', 10_050], ['1.500', 150_000], ['1,500', 150_000],
  ['1.500,50', 150_050], ['0', 0], ['', null], ['-5', null], ['cien', null], ['1.50.0', null], ['1,2345', null],
])('lee «%s»', (text, cents) => expect(parseMoney(text)).toBe(cents))

it('muestra centavos solo si los hay', () => {
  const plain = (cents: number) => formatMoney(cents, { currency: 'BOB', locale: 'es-BO' }).replace(/\s/g, ' ')
  expect(plain(15_000)).toMatch(/^Bs ?150$/)
  expect(plain(15_050)).toMatch(/^Bs ?150,50$/)
})
