import type { LocalDate } from '@/core/time'
import type { DecisionKind, DecisionUse, ImageDecision, ImageUse, Photo, UseState } from '../types'

/**
 * SUPUESTO SIN VALIDAR: autorizar «todas las fotos» incluye las que se tomen después.
 * Para cambiarlo alcanza con poner `false`: cambian los textos y las autorizaciones nuevas.
 * Cada decisión guarda con qué regla se registró, así que las anteriores no se alteran.
 */
export const ALL_PHOTOS_INCLUDE_FUTURE: boolean = true

/** Un rechazo o una revocación general siempre alcanzan también a lo que venga. */
export const includesFuture = (decision: DecisionKind): boolean => decision !== 'granted' || ALL_PHOTOS_INCLUDE_FUTURE

type Target = Pick<Photo, 'id' | 'encounterId' | 'takenAt'>

const covers = ({ scope, recordedAt }: ImageDecision, photo: Target): boolean => {
  switch (scope.kind) {
    case 'all':
      return scope.includesFuture !== false || photo.takenAt <= recordedAt
    case 'encounter':
      return scope.encounterId === photo.encounterId
    case 'photos':
      return scope.photoIds.includes(photo.id)
  }
}

const latest = <T extends ImageDecision>(decisions: readonly T[]): T | undefined =>
  decisions.reduce<T | undefined>((last, d) => (!last || d.sequence > last.sequence ? d : last), undefined)

/**
 * Última decisión que alcanza a la foto. Un rechazo o una revocación general
 * también deja sin efecto los permisos puntuales anteriores.
 */
export const decisionFor = <T extends ImageDecision>(decisions: readonly T[], photo: Target, use: ImageUse): T | undefined =>
  latest(decisions.filter((d) => d.use === use && covers(d, photo)))

export const stateOf = (decision: ImageDecision | undefined, today: LocalDate): UseState => {
  if (!decision) return 'unrecorded'
  if (decision.decision === 'granted' && decision.expiresOn && decision.expiresOn < today) return 'expired'
  return decision.decision
}

/** Solo `granted` habilita. Todo lo demás, incluido no tener registro, bloquea. */
export const permissionFor = (decisions: readonly ImageDecision[], photo: Target, use: ImageUse, today: LocalDate): UseState =>
  stateOf(decisionFor(decisions, photo, use), today)

/** Última decisión registrada para una finalidad, sin mirar su alcance. */
export const lastDecision = <T extends ImageDecision>(decisions: readonly T[], use: DecisionUse): T | undefined =>
  latest(decisions.filter((d) => d.use === use))

export interface UseSummary {
  /** `partial`: autorizado solo para algunas de las fotos. */
  state: UseState | 'partial'
  granted: number
  total: number
}

export function summarizeUse(
  decisions: readonly ImageDecision[],
  photos: readonly Target[],
  use: ImageUse,
  today: LocalDate,
): UseSummary {
  // Una toma futura cualquiera: solo la alcanza lo que vale para todas.
  const general = permissionFor(decisions, { id: '', encounterId: '', takenAt: '9999' }, use, today)
  const states = photos.map((photo) => permissionFor(decisions, photo, use, today))
  const granted = states.filter((s) => s === 'granted').length
  const total = photos.length
  if (!total) return { state: general, granted, total }
  if (granted === total) return { state: 'granted', granted, total }
  if (granted > 0) return { state: 'partial', granted, total }
  // Ninguna habilitada: se informa la decisión más reciente, no un «sin registrar» que invite a insistir.
  return { state: stateOf(lastDecision(decisions, use), today), granted, total }
}
