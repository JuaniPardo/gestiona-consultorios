import sharp from 'sharp'

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024
/** Un archivo chico puede descomprimirse en una imagen enorme. */
const MAX_PIXELS = 60_000_000
const CONTENT_TYPE: Partial<Record<string, string>> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

const open = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: MAX_PIXELS })

/** El tipo sale del contenido, no de lo que dijo quien lo subió. `null`: no es una foto admitida. */
export async function inspect(bytes: Uint8Array): Promise<{ contentType: string; thumbnail: Buffer } | null> {
  try {
    const contentType = CONTENT_TYPE[(await open(bytes).metadata()).format ?? '']
    if (!contentType) return null
    const thumbnail = await open(bytes).autoOrient().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer()
    return { contentType, thumbnail }
  } catch {
    return null
  }
}

/** Para lo que sale de la historia: misma imagen, sin lugar, fecha ni datos del teléfono. */
export const withoutMetadata = (bytes: Uint8Array): Promise<Buffer> => open(bytes).autoOrient().jpeg({ quality: 92 }).toBuffer()

/** La app ya manda la foto reducida: algo más grande que esto no salió de ahí. */
const MAX_AVATAR_PIXELS = 4_000_000

/** Foto de perfil: cuadrada, de unos pocos KB y sin datos del teléfono. `null`: no es una foto admitida. */
export async function toAvatar(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_AVATAR_PIXELS })
    if (!CONTENT_TYPE[(await image.metadata()).format ?? '']) return null
    return await image.autoOrient().resize(160, 160, { fit: 'cover' }).webp({ quality: 75 }).toBuffer()
  } catch {
    return null
  }
}
