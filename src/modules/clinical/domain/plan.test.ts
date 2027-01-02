import { describe, expect, it } from 'vitest'
import type { PlanStep } from '../types'
import { applyPlanChange, canMove, diffPlans, PlanRuleError } from './plan'

const steps: PlanStep[] = [
  { id: 'a', title: 'Toxina', status: 'done', encounterId: 'v1' },
  { id: 'b', title: 'Labios', status: 'agreed' },
  { id: 'c', title: 'Bioestimulador', status: 'discussed' },
  { id: 'd', title: 'Control', status: 'agreed' },
]
const context = {
  newId: () => 'nuevo',
  encounters: [
    { id: 'v1', procedures: [{ name: 'Toxina', zones: [], products: [] }] },
    { id: 'v2', procedures: [] },
  ],
}
const apply = (change: Parameters<typeof applyPlanChange>[1]) => applyPlanChange(steps, change, context)

describe('cambios del plan', () => {
  it('acordar no equivale a realizar', () => {
    const next = apply({ type: 'set_status', stepId: 'c', status: 'agreed' })
    expect(next.find((s) => s.id === 'c')).toMatchObject({ status: 'agreed' })
    expect(next.filter((s) => s.status === 'done')).toHaveLength(1)
  })

  it('realizar exige una visita propia con un procedimiento registrado', () => {
    expect(apply({ type: 'complete', stepId: 'b', encounterId: 'v1' })[1]).toMatchObject({ status: 'done', encounterId: 'v1' })
    expect(() => apply({ type: 'complete', stepId: 'b', encounterId: 'ajena' })).toThrow(PlanRuleError)
    expect(() => apply({ type: 'complete', stepId: 'b', encounterId: 'v2' })).toThrow(/procedimiento/)
  })

  it('un paso realizado no se edita ni se quita, pero se puede corregir su estado', () => {
    expect(() => apply({ type: 'edit', stepId: 'a', title: 'Otra', timeframe: undefined, note: undefined })).toThrow(PlanRuleError)
    expect(() => apply({ type: 'remove', stepId: 'a' })).toThrow(PlanRuleError)
    expect(apply({ type: 'set_status', stepId: 'a', status: 'agreed' })[0]).toEqual({ id: 'a', title: 'Toxina', status: 'agreed' })
  })

  it('ordena dentro del mismo estado', () => {
    expect(apply({ type: 'move', stepId: 'd', direction: 'up' }).map((s) => s.id)).toEqual(['a', 'd', 'c', 'b'])
    expect(canMove(steps, 'b', 'up')).toBe(false)
    expect(canMove(steps, 'b', 'down')).toBe(true)
  })

  it('no modifica la revisión anterior', () => {
    const copy = structuredClone(steps)
    apply({ type: 'remove', stepId: 'b' })
    apply({ type: 'move', stepId: 'd', direction: 'up' })
    expect(steps).toEqual(copy)
  })

  it('cuenta los cambios entre revisiones', () => {
    const agreed = apply({ type: 'set_status', stepId: 'c', status: 'agreed' })
    expect(diffPlans(steps, agreed)).toEqual([{ kind: 'status', title: 'Bioestimulador', status: 'agreed', from: 'discussed' }])
    expect(diffPlans(steps, apply({ type: 'remove', stepId: 'b' }))).toEqual([{ kind: 'removed', title: 'Labios' }])
    expect(diffPlans(steps, apply({ type: 'move', stepId: 'd', direction: 'up' }))).toEqual([{ kind: 'reordered' }])
  })
})
