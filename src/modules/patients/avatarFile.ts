import { ApiError } from '@/core/http/client'

const SIDE = 320

/**
 * Recorta al centro y achica la foto en el teléfono: se suben unos 30 KB en vez de varios MB.
 * El navegador endereza la imagen al dibujarla, y el dibujo no conserva lugar ni fecha.
 */
export async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    // Un PNG transparente quedaría negro en JPG.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, SIDE, SIDE)
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, SIDE, SIDE)
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]!
  } catch {
    throw new ApiError(0, { code: 'validation', message: 'No pudimos abrir esa foto. Probá con otra.' })
  } finally {
    URL.revokeObjectURL(url)
  }
}
