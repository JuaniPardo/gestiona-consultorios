import { describe, expect, it } from 'vitest'
import type { ImageDecision, Photo } from '../types'
import { comparableSets } from './compare'
import { permissionFor, summarizeUse } from './consent'

const TODAY = '2027-01-06'
const photo = { id: 'f1', encounterId: 'v1', takenAt: '2026-12-01T00:00:00Z' }
const other = { id: 'f2', encounterId: 'v2', takenAt: '2027-01-05T00:00:00Z' }
let sequence = 0
const decide = (extra: Partial<ImageDecision>): ImageDecision => ({
  id: `d${++sequence}`, organizationId: 'o', patientId: 'p', sequence, use: 'teaching', decision: 'granted',
  scope: { kind: 'all' }, evidence: 'x', recordedBy: 'u', recordedAt: '2027-01-01T00:00:00Z', ...extra,
})
const teaching = (decisions: ImageDecision[], target = photo) => permissionFor(decisions, target, 'teaching', TODAY)

describe('permiso por finalidad', () => {
  it('sin registro no habilita, y una finalidad no habilita otra', () => {
    expect(teaching([])).toBe('unrecorded')
    expect(permissionFor([decide({})], photo, 'social_media', TODAY)).toBe('unrecorded')
    expect(teaching([decide({ use: 'clinical_documentation' })])).toBe('unrecorded')
  })

  it('el alcance limita a la visita o las fotos elegidas', () => {
    const visit = [decide({ scope: { kind: 'encounter', encounterId: 'v1' } })]
    const picked = [decide({ scope: { kind: 'photos', photoIds: ['f1'] } })]
    for (const decisions of [visit, picked]) {
      expect(teaching(decisions)).toBe('granted')
      expect(teaching(decisions, other)).toBe('unrecorded')
      expect(summarizeUse(decisions, [photo, other], 'teaching', TODAY)).toEqual({ state: 'partial', granted: 1, total: 2 })
    }
  })

  it('«todas» alcanza a las próximas, salvo que se haya registrado sin ellas', () => {
    expect(teaching([decide({})], other)).toBe('granted')
    const upToNow = [decide({ scope: { kind: 'all', includesFuture: false } })]
    expect(teaching(upToNow)).toBe('granted')
    expect(teaching(upToNow, other)).toBe('unrecorded')
  })

  it('una revocación general anula los permisos puntuales previos, y uno posterior vuelve a habilitar', () => {
    const point = decide({ scope: { kind: 'photos', photoIds: ['f1'] } })
    const revoked = decide({ decision: 'revoked' })
    expect(teaching([revoked, point])).toBe('revoked')
    expect(teaching([point, revoked, decide({ scope: { kind: 'photos', photoIds: ['f1'] } })])).toBe('granted')
  })

  it('vale hasta el último día inclusive', () => {
    expect(teaching([decide({ expiresOn: TODAY })])).toBe('granted')
    expect(teaching([decide({ expiresOn: '2027-01-05' })])).toBe('expired')
  })
})

it('solo agrupa para comparar la misma zona y la misma vista, de la más antigua a la más reciente', () => {
  const take = (id: string, zone: Photo['zone'], view: Photo['view'], day: string): Photo => ({
    id, zone, view, takenAt: `2026-${day}T12:00:00Z`, organizationId: 'o', patientId: 'p', encounterId: day, takenBy: 'u',
  })
  const sets = comparableSets([
    take('b', 'lips', 'front', '12-01'), take('a', 'lips', 'front', '10-01'),
    take('c', 'lips', 'profile_left', '12-01'), take('d', 'eyes', 'front', '12-01'),
  ])
  expect(sets.map((s) => s.photos.map((p) => p.id).join()).sort()).toEqual(['a,b', 'c', 'd'])
})
