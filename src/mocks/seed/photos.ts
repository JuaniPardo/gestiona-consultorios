import { paletteOf, renderIllustration, type IllustrationSpec } from '@/modules/photos/domain/illustration'
import type { ImageDecision, Photo } from '@/modules/photos/types'
import type { PhotoFileRow } from '../db'
import type { SeedData } from './build'
import { STORY_PATIENT_ID, type ClinicalSeed } from './clinical'

export const fileRow = (photo: Photo, spec: IllustrationSpec): PhotoFileRow => ({
  photoId: photo.id,
  organizationId: photo.organizationId,
  original: renderIllustration(spec),
  thumbnail: renderIllustration(spec, 240),
})

const TAKES: Pick<Photo, 'zone' | 'view'>[] = [
  { zone: 'full_face', view: 'front' },
  { zone: 'full_face', view: 'oblique_right' },
  { zone: 'upper_third', view: 'front' },
  { zone: 'lips', view: 'front' },
]

/** Cómo se ve el dibujo en cada visita del recorrido de ejemplo. */
const LOOKS = [
  { lines: 0.9, lips: 0.15 },
  { lines: 0.8, lips: 0.15 },
  { lines: 0.15, lips: 0.8 },
]

/** Fotos del recorrido de ejemplo y la combinación de la prueba negativa: docencia sí, redes no. */
export function buildPhotoSeed(data: SeedData & ClinicalSeed) {
  const photos: Photo[] = []
  const photoFiles: PhotoFileRow[] = []
  const visits = data.encounters
    .filter((e) => e.patientId === STORY_PATIENT_ID)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
  const takenBy = data.professionals[0]!.userId!
  visits.forEach((visit, v) =>
    TAKES.forEach((take, t) => {
      const photo: Photo = {
        id: `foto_${v + 1}_${t + 1}`, organizationId: visit.organizationId, patientId: visit.patientId,
        encounterId: visit.id, ...take, takenAt: visit.occurredAt, takenBy,
      }
      photos.push(photo)
      photoFiles.push(fileRow(photo, { ...take, ...LOOKS[v]!, variant: v * 3 + t, palette: paletteOf(visit.patientId) }))
    }),
  )
  const first = visits[0]!
  const decide = (sequence: number, rest: Pick<ImageDecision, 'use' | 'decision' | 'evidence'>): ImageDecision => ({
    id: `decision_${sequence}`, organizationId: first.organizationId, patientId: first.patientId, sequence,
    scope: { kind: 'all' }, recordedBy: takenBy, recordedAt: first.closedAt, ...rest,
  })
  const imageDecisions = [
    decide(1, { use: 'clinical_documentation', decision: 'granted', evidence: 'Consentimiento de ejemplo, en papel' }),
    decide(2, { use: 'teaching', decision: 'granted', evidence: 'Autorización de ejemplo, en papel' }),
    decide(3, { use: 'social_media', decision: 'rejected', evidence: 'Lo dijo en la consulta' }),
  ]
  return { photos, photoFiles, imageDecisions }
}
