import type { DecisionScope, DecisionUse, PhotoRecord, PhotoView, PhotoVisit, PhotoZone, UseState } from '../types'

export const ZONE_LABELS: Record<PhotoZone, string> = {
  full_face: 'Rostro completo',
  upper_third: 'Frente y entrecejo',
  eyes: 'Ojos',
  cheeks: 'Mejillas',
  lips: 'Labios',
  jawline: 'Mentón y mandíbula',
  neck: 'Cuello',
  body: 'Cuerpo',
}

export const VIEW_LABELS: Record<PhotoView, string> = {
  front: 'De frente',
  oblique_left: 'Tres cuartos, lado izquierdo',
  oblique_right: 'Tres cuartos, lado derecho',
  profile_left: 'Perfil izquierdo',
  profile_right: 'Perfil derecho',
}

export const photoLabel = ({ zone, view }: { zone: PhotoZone; view: PhotoView }): string =>
  `${ZONE_LABELS[zone]}, ${VIEW_LABELS[view].toLowerCase()}`

export const USE_LABELS: Record<DecisionUse, string> = {
  clinical_documentation: 'Documentación clínica',
  show_to_patients: 'Mostrar a otra paciente',
  social_media: 'Redes sociales',
  teaching: 'Docencia o cursos',
}

export const STATE_LABELS: Record<UseState, string> = {
  unrecorded: 'Sin registrar',
  granted: 'Autorizado',
  rejected: 'Rechazado',
  revoked: 'Revocado',
  expired: 'Vencido',
}

export const STATE_COLORS: Record<UseState | 'partial', string> = {
  unrecorded: 'gray',
  granted: 'success',
  partial: 'warning',
  rejected: 'danger',
  revoked: 'danger',
  expired: 'warning',
}

export const visitTitle = (visit: PhotoVisit): string => visit.procedures.join(', ') || visit.reason || 'Consulta sin motivo escrito'

export function describeScope(scope: DecisionScope, record: PhotoRecord, dateOf: (visit: PhotoVisit) => string): string {
  switch (scope.kind) {
    case 'all':
      return scope.includesFuture === false ? 'Todas las fotos tomadas hasta ese día' : 'Todas las fotos, también las próximas'
    case 'encounter': {
      const visit = record.visits.find((v) => v.id === scope.encounterId)
      return visit ? `Las fotos de la visita del ${dateOf(visit)}` : 'Las fotos de una visita'
    }
    case 'photos':
      return scope.photoIds.length === 1 ? 'Una foto elegida' : `${scope.photoIds.length} fotos elegidas`
  }
}
