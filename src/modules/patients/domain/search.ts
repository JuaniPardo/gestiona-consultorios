import { normalizePhone, normalizeText } from '@/core/text'
import { patientName, type DuplicateCandidate, type Patient } from '../types'

/** Menor es mejor; `null` si no coincide. */
function rank(patient: Patient, text: string, digits: string): number | null {
  if (digits.length >= 3 && patient.phone) {
    const phone = normalizePhone(patient.phone)
    if (phone === digits) return 0
    if (phone.endsWith(digits)) return 1
    if (phone.includes(digits)) return 2
  }
  if (!text) return null
  const name = normalizeText(patientName(patient))
  if (name === text) return 0
  const words = name.split(' ')
  const terms = text.split(' ')
  // Cada término debe iniciar una palabra distinta: «ma fer» encuentra «María Fernández».
  const free = [...words]
  const all = terms.every((term) => {
    const i = free.findIndex((word) => word.startsWith(term))
    if (i < 0) return false
    free.splice(i, 1)
    return true
  })
  if (all) return terms[0] === words[0] ? 3 : 4
  return text.length >= 3 && name.includes(text) ? 5 : null
}

/** Busca por nombre, apellido o teléfono, sin distinguir tildes ni formato. */
export function searchPatients(patients: readonly Patient[], query: string): Patient[] {
  const text = normalizeText(query)
  const digits = /^[\d\s+()\-.]+$/.test(query.trim()) ? normalizePhone(query) : ''
  if (!text) return []
  return patients
    .map((patient) => ({ patient, score: rank(patient, digits ? '' : text, digits) }))
    .filter((r): r is { patient: Patient; score: number } => r.score !== null)
    .sort(
      (a, b) =>
        a.score - b.score || patientName(a.patient).localeCompare(patientName(b.patient), 'es') ||
        a.patient.id.localeCompare(b.patient.id),
    )
    .map((r) => r.patient)
}

/** Mismo teléfono o mismo nombre. Avisa, nunca impide: un teléfono puede ser compartido. */
export function findDuplicates(
  patients: readonly Patient[],
  input: Pick<Patient, 'firstName' | 'lastName' | 'phone'>,
): DuplicateCandidate[] {
  const phone = input.phone ? normalizePhone(input.phone) : ''
  const name = normalizeText(patientName(input))
  const result: DuplicateCandidate[] = []
  for (const patient of patients) {
    if (phone && patient.phone && normalizePhone(patient.phone) === phone) result.push({ patient, reason: 'same_phone' })
    // Solo el nombre de pila coincide con demasiadas personas para avisar.
    else if (input.lastName && normalizeText(patientName(patient)) === name) result.push({ patient, reason: 'same_name' })
  }
  return result
}
