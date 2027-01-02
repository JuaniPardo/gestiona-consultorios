import type { PlanChange } from '../schemas'
import type { Encounter, PlanStep, PlanStepStatus } from '../types'

/** Un cambio que no se puede aplicar. El mensaje se muestra tal cual. */
export class PlanRuleError extends Error {}

const neighbour = (steps: readonly PlanStep[], index: number, direction: 'up' | 'down'): number => {
  const delta = direction === 'up' ? -1 : 1
  let i = index + delta
  // El orden se lee dentro de cada grupo, así que se saltean los pasos de otros.
  while (steps[i] && steps[i]!.status !== steps[index]!.status) i += delta
  return steps[i] ? i : -1
}

export const canMove = (steps: readonly PlanStep[], stepId: string, direction: 'up' | 'down'): boolean =>
  neighbour(steps, steps.findIndex((s) => s.id === stepId), direction) >= 0

/** Devuelve el plan resultante sin modificar el anterior. */
export function applyPlanChange(
  steps: readonly PlanStep[],
  change: PlanChange,
  context: { newId: () => string; encounters: readonly Pick<Encounter, 'id' | 'procedures'>[] },
): PlanStep[] {
  if (change.type === 'add') {
    const { title, status, timeframe, note } = change
    return [...steps, { id: context.newId(), title, status, timeframe, note }]
  }
  const index = steps.findIndex((s) => s.id === change.stepId)
  const step = steps[index]
  if (!step) throw new PlanRuleError('Ese paso ya no está en el plan')
  const replace = (next: PlanStep) => steps.map((s) => (s === step ? next : s))

  switch (change.type) {
    case 'edit':
      if (step.status === 'done') throw new PlanRuleError('Un paso realizado no se edita')
      return replace({ ...step, title: change.title, timeframe: change.timeframe, note: change.note })
    case 'remove':
      if (step.status === 'done') throw new PlanRuleError('Un paso realizado no se quita del plan')
      return steps.filter((s) => s !== step)
    case 'set_status': {
      const { encounterId: _encounterId, ...rest } = step
      return replace({ ...rest, status: change.status })
    }
    case 'complete': {
      const encounter = context.encounters.find((e) => e.id === change.encounterId)
      if (!encounter) throw new PlanRuleError('Elegí una visita de esta paciente')
      if (!encounter.procedures.length) throw new PlanRuleError('En esa visita no se registró ningún procedimiento')
      return replace({ ...step, status: 'done', encounterId: encounter.id })
    }
    case 'move': {
      const target = neighbour(steps, index, change.direction)
      if (target < 0) return [...steps]
      const next = [...steps]
      next[index] = steps[target]!
      next[target] = step
      return next
    }
  }
}

export type PlanDifference =
  | { kind: 'added'; title: string; status: PlanStepStatus }
  | { kind: 'status'; title: string; status: PlanStepStatus; from: PlanStepStatus }
  | { kind: 'edited'; title: string }
  | { kind: 'removed'; title: string }
  | { kind: 'reordered' }

/** Qué cambió entre dos revisiones, para contarlo en palabras. */
export function diffPlans(before: readonly PlanStep[], after: readonly PlanStep[]): PlanDifference[] {
  const previous = new Map(before.map((s) => [s.id, s]))
  const result: PlanDifference[] = []
  for (const step of after) {
    const old = previous.get(step.id)
    if (!old) result.push({ kind: 'added', title: step.title, status: step.status })
    else if (old.status !== step.status) {
      result.push({ kind: 'status', title: step.title, status: step.status, from: old.status })
    } else if (old.title !== step.title || old.timeframe !== step.timeframe || old.note !== step.note) {
      result.push({ kind: 'edited', title: step.title })
    }
  }
  const remaining = new Set(after.map((s) => s.id))
  for (const step of before) if (!remaining.has(step.id)) result.push({ kind: 'removed', title: step.title })
  const order = (steps: readonly PlanStep[], other: Set<string>) =>
    steps.filter((s) => other.has(s.id)).map((s) => s.id).join()
  if (order(before, remaining) !== order(after, new Set(previous.keys()))) result.push({ kind: 'reordered' })
  return result
}
