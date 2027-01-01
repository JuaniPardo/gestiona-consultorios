import { capitalize, normalizePhone, normalizeText } from '@/core/text'
import type { Service } from '@/modules/catalog/types'
import { searchPatients } from '@/modules/patients/domain/search'
import { patientName, type Patient } from '@/modules/patients/types'
import type { Suggestion } from '../types'

/** Abreviaturas que por sí solas no alcanzan para elegir un servicio. */
const NEEDS_CONTEXT: Record<string, string> = { ts: 'tercio superior', ff: 'full face' }
/** Servicios que se reservan por zona: el nombre solo no la dice. */
const ZONED_TERMS = new Set(['botox', 'btx', 'toxina'])
const FILLER = new Set(['de', 'del', 'la', 'con', 'y', 'para', 'turno', 'cita', 'sra', 'srta', 'sr'])
const BLOCK_WORDS = ['mantenimiento', 'bloqueo', 'bloqueado', 'almuerzo', 'reunion', 'vacaciones', 'curso', 'no agendar', 'cerrado']

const hasPhrase = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `)
const plain = (text: string) => normalizeText(text.replace(/[^\p{L}\p{N}\s]/gu, ' '))

export const looksLikeBlock = (text: string): boolean => BLOCK_WORDS.some((word) => hasPhrase(plain(text), word))

/** ¿Se pasa de una palabra a la otra con un solo cambio? «karla» y «carla». */
export function isOneEditAway(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const skipA = a.length >= b.length ? 1 : 0
  const skipB = b.length >= a.length ? 1 : 0
  return a.slice(i + skipA) === b.slice(i + skipB)
}

/** Coincidencias por sonido o error de tipeo. Solo si no hay ninguna directa. */
export function searchSimilar(patients: readonly Patient[], query: string): Patient[] {
  const terms = normalizeText(query).split(' ').filter((t) => t.length >= 4)
  if (!terms.length) return []
  return patients.filter((patient) => {
    const words = normalizeText(patientName(patient)).split(' ')
    return terms.every((term) => words.some((word) => isOneEditAway(term, word)))
  })
}

/**
 * Interpreta lo que se escribió al reservar. Usa solo el texto, los nombres, los
 * teléfonos y el diccionario de la organización.
 */
export function suggest(text: string, patients: readonly Patient[], services: readonly Service[]): Suggestion {
  const phoneMatch = /\+?\d[\d\s-]{5,}\d/.exec(text)
  const phone = phoneMatch && normalizePhone(phoneMatch[0]).length >= 7 ? phoneMatch[0].trim() : undefined
  let rest = plain(phone ? text.replace(phone, ' ') : text)

  // Primero las expresiones largas: «relleno labios» antes que «relleno».
  const phrases = services
    .flatMap((s) => [s.name, ...s.aliases].map((alias) => ({ phrase: plain(alias), serviceId: s.id })))
    .filter((p) => p.phrase)
    .sort((a, b) => b.phrase.length - a.phrase.length)
  const found = new Set<string>()
  let zoneMissing = false
  for (const { phrase, serviceId } of phrases) {
    if (!hasPhrase(rest, phrase)) continue
    found.add(serviceId)
    zoneMissing ||= ZONED_TERMS.has(phrase)
    rest = ` ${rest} `.replace(` ${phrase} `, ' ').trim()
  }

  const words = rest.split(' ').filter(Boolean)
  const unclear = words.filter((w) => w in NEEDS_CONTEXT)
  const isName = (w: string) => !(w in NEEDS_CONTEXT) && !FILLER.has(w) && !/\d/.test(w)
  const nameKeys = new Set(words.filter(isName))
  // Se recupera la escritura original, con sus tildes.
  const patientQuery = text
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => nameKeys.has(normalizeText(w)))
    .map(capitalize)
    .join(' ')

  const byPhone = phone ? searchPatients(patients, phone) : []
  const byName = patientQuery ? searchPatients(patients, patientQuery) : []
  const candidates = byPhone.length ? byPhone : byName
  const only = candidates.length === 1 ? candidates[0]! : undefined
  // Un teléfono puede ser compartido o haber cambiado de dueña: si el nombre no acompaña, no proponer.
  const agrees = only && (!byPhone.length || !patientQuery || byName.some((p) => p.id === only.id))

  return {
    patientQuery,
    phone,
    patient: agrees
      ? { id: only.id, firstName: only.firstName, lastName: only.lastName, phone: only.phone }
      : undefined,
    candidateCount: candidates.length,
    serviceId: found.size === 1 ? [...found][0] : undefined,
    hint: hintFor(found.size, unclear, zoneMissing),
  }
}

function hintFor(services: number, unclear: string[], zoneMissing: boolean): string | undefined {
  if (services > 1) return 'El texto nombra más de un servicio'
  const term = unclear[0]
  if (services === 0 && term) return `«${term.toUpperCase()}» puede ser ${NEEDS_CONTEXT[term]}: elegí el servicio`
  if (zoneMissing && !unclear.length) return 'El texto no dice la zona'
  return undefined
}
