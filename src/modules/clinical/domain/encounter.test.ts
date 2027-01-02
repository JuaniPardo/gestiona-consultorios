import { describe, expect, it } from 'vitest'
import type { Encounter, EncounterAmendment, ProcedureTemplate } from '../types'
import { addIndications, applyAmendments, checkContent, emptyContent, fromPrevious, fromTemplate, toDraftContent } from './encounter'

const template: ProcedureTemplate = {
  id: 't', organizationId: 'o', name: 'Toxina', zones: ['Frente'], products: [{ name: 'Toxina', unit: 'U' }], version: 1,
}
const done = { name: 'Toxina', zones: ['Frente'], products: [{ name: 'Toxina', amount: 0.5, unit: 'U', lot: 'A1' }] }

describe('borrador de la consulta', () => {
  it('la plantilla no da por tratada ninguna zona ni inventa cantidades', () => {
    const procedure = fromTemplate(template)
    expect(procedure).toMatchObject({ zoneOptions: ['Frente'], zones: [], products: [{ amount: '', lot: '' }] })
    const { problems } = checkContent({ ...emptyContent(), reason: 'x', procedures: [procedure] })
    expect(problems).toEqual({ [`${procedure.products[0]!.id}.amount`]: 'Escribí la cantidad' })
  })

  it('repetir lo anterior muestra la cantidad pero exige cargarla y revisar', () => {
    const procedure = fromPrevious(done, '2026-12-01T14:00:00Z')
    expect(procedure.products[0]).toMatchObject({ amount: '', lot: '', previousAmount: '0,5 U' })
    procedure.products[0]!.amount = '0,7'
    const draft = { ...emptyContent(), reason: 'x', procedures: [procedure] }
    expect(checkContent(draft).problems).toEqual({ [`${procedure.id}.reviewed`]: 'Confirmá que lo revisaste' })
    procedure.reviewed = true
    expect(checkContent(draft).content!.procedures[0]!.products[0]!.amount).toBe(0.7)
  })

  it('pasar una visita al formulario y volver no cambia nada', () => {
    const content = { reason: 'Control', evaluation: 'Bien', procedures: [done] }
    expect(checkContent(toDraftContent(content)).content).toEqual(content)
  })

  it('suma indicaciones sin pisar ni repetir', () => {
    expect(addIndications('Frío', 'Sol no')).toBe('Frío\nSol no')
    expect(addIndications('Frío\nSol no', 'Sol no')).toBe('Frío\nSol no')
  })
})

it('una corrección puede vaciar un campo y conserva el original', () => {
  const encounter = { id: 'e', reason: 'A', evaluation: 'Error', procedures: [] } as unknown as Encounter
  const amendment = { encounterId: 'e', number: 1, content: { reason: 'B', procedures: [] } } as unknown as EncounterAmendment
  const view = applyAmendments(encounter, [amendment])
  expect(view).toMatchObject({ reason: 'B', original: { reason: 'A', evaluation: 'Error' } })
  expect(view.evaluation).toBeUndefined()
})
