import { describe, expect, it } from 'vitest'
import { CORVERA_SERVICES } from '@/mocks/seed/corvera'
import type { Appointment } from '@/modules/agenda/types'
import type { Patient } from '@/modules/patients/types'
import { ownNotes, projectToGoogle } from './googleProjection'
import { looksLikeBlock, suggest } from './suggest'

const patient = (id: string, firstName: string, lastName?: string, phone?: string): Patient => ({
  id, organizationId: 'o', firstName, lastName, phone, createdAt: '', updatedAt: '', version: 1,
})
const patients = [
  patient('1', 'María', 'Fernández', '+591 50123456'),
  patient('2', 'María', 'Flores', '+591 50778812'),
  patient('3', 'Ana', 'Pérez', '+591 50451203'),
  patient('4', 'Carla', 'Montaño'),
  patient('5', 'Lucía', 'Salinas', '+591 50236644'),
  patient('6', 'Julia', 'Salinas', '+591 50236644'),
]
const services = CORVERA_SERVICES.map(({ key, ...s }) => ({ id: key, organizationId: 'o', ...s }))
const read = (text: string) => suggest(text, patients, services)

describe('sugerencias', () => {
  it('varias Marías: propone el servicio y nunca elige por ella', () => {
    expect(read('María Botox')).toMatchObject({ patientQuery: 'María', candidateCount: 2, serviceId: 'botox', hint: 'El texto no dice la zona' })
    expect(read('María Botox').patient).toBeUndefined()
  })
  it('una sola coincidencia se propone', () => {
    expect(read('Carla labios')).toMatchObject({ patient: { id: '4' }, serviceId: 'labios' })
    expect(read('ana perez')).toMatchObject({ patient: { id: '3' }, serviceId: undefined })
  })
  it.each([
    ['Ana relleno de labios', 'labios'],
    ['Ana BTX', 'botox'],
    ['Ana relleno', 'hialuronico'],
    ['Ana botox y labios', undefined],
  ])('interpreta el diccionario: %s', (text, serviceId) => expect(read(text).serviceId).toBe(serviceId))
  it('TS y FF piden contexto', () => {
    expect(read('Ana TS')).toMatchObject({ patientQuery: 'Ana', serviceId: undefined })
    expect(read('Ana TS').hint).toContain('tercio superior')
    expect(read('Ana botox TS')).toMatchObject({ serviceId: 'botox', hint: undefined })
  })
  it('usa el teléfono, salvo que sea compartido o no coincida el nombre', () => {
    expect(read('María 50123456 botox')).toMatchObject({ patient: { id: '1' }, phone: '50123456', patientQuery: 'María' })
    expect(read('50236644').candidateCount).toBe(2)
    expect(read('Sofía 50123456').patient).toBeUndefined()
  })
  it('reconoce posibles bloqueos', () => {
    expect(looksLikeBlock('Mantenimiento láser')).toBe(true)
    expect(looksLikeBlock('Ana láser')).toBe(false)
  })
})

describe('evento de Google', () => {
  const appointment: Appointment = {
    id: 'a', organizationId: 'o', professionalId: 'p', patientId: '1', serviceId: 'botox', start: 's', end: 'e',
    originalText: 'María Botox', origin: 'google', confirmation: 'not_requested', deposit: 'pending', attention: 'scheduled',
    sync: 'pending', version: 1, createdAt: '', updatedAt: '',
  }
  const project = (extra: Partial<Appointment> = {}, currentDescription = '') =>
    projectToGoogle({ appointment: { ...appointment, ...extra }, patient: patients[0], currentDescription, link: '/x', profile: 'reduced' })

  it('muestra la versión reducida, sin servicio ni teléfono', () => {
    const content = project()
    expect(content.summary).toBe('María F. · Pendiente')
    expect(JSON.stringify(content)).not.toMatch(/botox|toxina|50123456|Fernández/i)
  })
  it('completar no confirma', () => expect(project({ confirmation: 'confirmed' }).summary).toBe('María F. · Confirmada'))
  it('incompleto conserva el título original', () => expect(project({ serviceId: undefined }).summary).toBe('María Botox'))
  it('lo anotado en la app nunca sale, aunque esté incompleto', () => {
    expect(project({ origin: 'app', serviceId: undefined }).summary).toBe('María F. · Pendiente')
    const noPatient = projectToGoogle({ appointment: { ...appointment, origin: 'app', patientId: undefined }, currentDescription: '', link: '/x' })
    expect(noPatient.summary).toBe('Turno reservado')
  })
  it('respeta las anotaciones propias y aplicarlo otra vez no cambia nada', () => {
    const once = project({}, 'Llega 10 min tarde')
    expect(ownNotes(once.description)).toBe('Llega 10 min tarde')
    expect(project({}, once.description)).toEqual(once)
    expect(project({ patientId: undefined }, once.description).description).toBe('Llega 10 min tarde')
  })
})
