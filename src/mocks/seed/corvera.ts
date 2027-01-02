import type { Organization, WorkingHours } from '@/core/organization/types'

export const CORVERA: Organization = {
  id: 'org_corvera',
  slug: 'corvera',
  name: 'Dra. Patricia Corvera',
  timezone: 'America/La_Paz',
  currency: 'BOB',
  locale: 'es-BO',
  status: 'active',
  modules: ['google_calendar', 'icloud_calendar', 'follow_ups', 'clinical'],
  branding: {
    displayName: 'Dra. Patricia Corvera',
    tagline: 'Medicina estética',
    monogram: 'PC',
    assets: {
      logoOnDark: 'brands/corvera/logo-fondo-oscuro.png',
      isotypeOnDark: 'brands/corvera/isotipo-fondo-oscuro.png',
      favicon: 'brands/corvera/favicon.png',
    },
    colors: {
      primary: '#2F4858',
      navigation: '#20343F',
      accent: '#C9A96E',
      soft: '#D4C4A8',
      background: '#F8F7F4',
      surface: '#FFFFFF',
      text: '#292D30',
      divider: '#E8E6E1',
    },
    fonts: {
      heading: '"Cormorant Garamond", Georgia, serif',
      body: '"Inter Variable", -apple-system, BlinkMacSystemFont, sans-serif',
    },
  },
}

/** Horario de atención de Corvera: lunes a viernes de 9 a 17, sábados de 9 a 12. */
export const CORVERA_HOURS: WorkingHours[] = [
  ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, from: '09:00', to: '17:00' })),
  { weekday: 6, from: '09:00', to: '12:00' },
]

/** Catálogo de ejemplo. Duraciones y abreviaturas son supuestos editables. */
export const CORVERA_SERVICES: { key: string; name: string; durationMin: number; aliases: string[] }[] = [
  { key: 'botox', name: 'Toxina botulínica', durationMin: 30, aliases: ['botox', 'btx', 'toxina'] },
  { key: 'labios', name: 'Relleno de labios', durationMin: 60, aliases: ['labios', 'relleno labios'] },
  { key: 'hialuronico', name: 'Ácido hialurónico', durationMin: 60, aliases: ['hialuronico', 'relleno', 'ah'] },
  { key: 'armonizacion', name: 'Armonización facial', durationMin: 90, aliases: ['armonizacion', 'full face'] },
  { key: 'bioestimulador', name: 'Bioestimulador', durationMin: 60, aliases: ['bioestimulador', 'bio'] },
  { key: 'mesoterapia', name: 'Mesoterapia facial', durationMin: 30, aliases: ['mesoterapia', 'meso'] },
  { key: 'peeling', name: 'Peeling', durationMin: 30, aliases: ['peeling', 'peel'] },
  { key: 'limpieza', name: 'Limpieza facial', durationMin: 60, aliases: ['limpieza'] },
  { key: 'laser', name: 'Depilación láser', durationMin: 30, aliases: ['laser', 'depilacion', 'depi'] },
  { key: 'plasma', name: 'Plasma rico en plaquetas', durationMin: 60, aliases: ['plasma', 'prp'] },
  { key: 'valoracion', name: 'Valoración', durationMin: 30, aliases: ['valoracion', 'consulta', 'primera vez'] },
  { key: 'control', name: 'Control', durationMin: 30, aliases: ['control', 'retoque'] },
]

/** Feriados nacionales de Bolivia, solo informativos. Revisar cada año. */
export const HOLIDAYS: [string, string][] = [
  ['2026-08-06', 'Día de la Independencia'],
  ['2026-11-02', 'Día de Todos los Difuntos'],
  ['2026-12-25', 'Navidad'],
  ['2027-01-01', 'Año Nuevo'],
  ['2027-01-22', 'Día del Estado Plurinacional'],
  ['2027-02-08', 'Carnaval'],
  ['2027-02-09', 'Carnaval'],
  ['2027-03-26', 'Viernes Santo'],
  ['2027-05-01', 'Día del Trabajo'],
  ['2027-05-27', 'Corpus Christi'],
  ['2027-06-21', 'Año Nuevo Andino'],
  ['2027-08-06', 'Día de la Independencia'],
  ['2027-11-02', 'Día de Todos los Difuntos'],
  ['2027-12-25', 'Navidad'],
]
