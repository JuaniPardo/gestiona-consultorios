import type { PatientAvatar } from '@/modules/patients/types'
import { paletteOf, renderIllustration } from '@/modules/photos/domain/illustration'

/** La demo es pública y no recibe fotos: guarda qué ilustración dibujar, no una imagen. */
export const exampleAvatar = (patientId: string, variant = 0) => `dibujo-${paletteOf(patientId)}-${variant}`

export function drawAvatar(id: string): PatientAvatar {
  const [, palette, variant] = id.split('-').map(Number)
  const svg = renderIllustration({ zone: 'full_face', view: 'front', lines: 0, lips: 0.5, palette: palette!, variant: variant! }, 160)
  return { id, image: `data:image/svg+xml,${encodeURIComponent(svg)}` }
}
