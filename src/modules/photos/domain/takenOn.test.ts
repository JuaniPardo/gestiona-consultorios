import sharp from 'sharp'
import { expect, it } from 'vitest'
import { instantOfDay, onlyDayKnown, readTakenOn } from './takenOn'

const image = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#c9a18b' } })
const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)])
const TZ = 'America/La_Paz'

it('lee el día en que se sacó, no el de la última edición', async () => {
  const photo = await image().withExif({
    IFD0: { Make: 'Celular', DateTime: '2026:12:30 10:00:00' }, IFD2: { DateTimeOriginal: '2026:11:27 23:50:00' },
  }).jpeg().toBuffer()
  expect(await readTakenOn(blob(photo))).toBe('2026-11-27')
  expect(await readTakenOn(blob(photo.subarray(0, 60)))).toBeUndefined()
})

it('sin esa fecha no inventa ninguna', async () => {
  const edited = await image().withExif({ IFD0: { DateTime: '2026:12:30 10:00:00' } }).jpeg().toBuffer()
  const empty = await image().withExif({ IFD2: { DateTimeOriginal: '0000:00:00 00:00:00' } }).jpeg().toBuffer()
  for (const bytes of [edited, empty, await image().jpeg().toBuffer(), await image().png().toBuffer(), Buffer.from('hola'), Buffer.alloc(0)]) {
    expect(await readTakenOn(blob(bytes))).toBeUndefined()
  }
})

it('distingue una foto con día de una con hora', () => {
  expect(onlyDayKnown(instantOfDay('2026-11-27', TZ), TZ)).toBe(true)
  expect(onlyDayKnown('2026-11-27T16:00:00.412Z', TZ)).toBe(false)
})
