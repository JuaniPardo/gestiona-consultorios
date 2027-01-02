import { isLocalDate, toInstant, toZoned, type Instant, type LocalDate } from '@/core/time'

const HEAD_BYTES = 256 * 1024
const EXIF_IFD = 0x8769
const DATE_TIME_ORIGINAL = 0x9003

/**
 * Día en que la cámara dice que sacó la foto. Solo mira esa fecha: la de modificación cambia al editar
 * y la del archivo puede ser la de la descarga. `undefined` si no la trae: capturas, mensajería, PNG.
 */
export async function readTakenOn(file: Blob): Promise<LocalDate | undefined> {
  try {
    return dateIn(new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer()))
  } catch {
    // Datos cortados o mal armados: es lo mismo que no traerlos.
    return undefined
  }
}

function dateIn(data: DataView): LocalDate | undefined {
  if (data.getUint16(0) !== 0xffd8) return undefined
  let at = 2
  // Los datos de la cámara van en un segmento APP1, antes de la imagen (SOS).
  while (data.getUint8(at) === 0xff && data.getUint8(at + 1) !== 0xda) {
    if (data.getUint8(at + 1) === 0xe1 && data.getUint32(at + 4) === 0x45786966) return fromTiff(data, at + 10)
    at += 2 + data.getUint16(at + 2)
  }
  return undefined
}

function fromTiff(data: DataView, start: number): LocalDate | undefined {
  const little = data.getUint16(start) === 0x4949
  const value = (directory: number, tag: number): number | undefined => {
    const count = data.getUint16(directory, little)
    for (let entry = directory + 2; entry < directory + 2 + count * 12; entry += 12) {
      if (data.getUint16(entry, little) === tag) return start + data.getUint32(entry + 8, little)
    }
    return undefined
  }
  const exif = value(start + data.getUint32(start + 4, little), EXIF_IFD)
  const text = exif === undefined ? undefined : value(exif, DATE_TIME_ORIGINAL)
  if (text === undefined) return undefined
  // «2026:11:27 15:04:05», en la hora del lugar.
  const day = String.fromCharCode(...Array.from({ length: 10 }, (_, i) => data.getUint8(text + i))).replaceAll(':', '-')
  return isLocalDate(day) ? day : undefined
}

/** De una foto de la galería se sabe el día y no la hora: se guarda al mediodía en punto. */
export const instantOfDay = (day: LocalDate, tz: string): Instant => toInstant(day, '12:00', tz)
export const onlyDayKnown = (takenAt: Instant, tz: string): boolean => toZoned(takenAt, tz).format('HH:mm:ss.SSS') === '12:00:00.000'
