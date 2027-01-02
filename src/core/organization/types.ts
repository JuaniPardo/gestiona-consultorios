import type { LocalTime } from '../time'

export type ModuleKey = 'google_calendar' | 'icloud_calendar' | 'whatsapp' | 'follow_ups' | 'clinical'

/** Marca por organización. Todo campo ausente cae en el tema neutro. */
export interface Branding {
  displayName: string
  tagline?: string
  /** Una o dos letras para el isotipo si no hay imagen. */
  monogram: string
  logoUrl?: string
  colors: {
    /** Acciones principales, selección y enlaces. */
    primary: string
    /** Navegación y encabezados oscuros. */
    navigation: string
    /** Detalles decorativos. Nunca para texto pequeño sobre blanco. */
    accent: string
    /** Superficies secundarias. */
    soft: string
    background: string
    surface: string
    text: string
    divider: string
  }
  fonts: { heading: string; body: string }
}

export interface Organization {
  id: string
  slug: string
  name: string
  timezone: string
  currency: string
  locale: string
  branding: Branding
  modules: ModuleKey[]
  status: 'active' | 'suspended'
}

/** Jornada laboral. Varias filas por día expresan el corte del mediodía. */
export interface WorkingHours {
  /** 0 = domingo … 6 = sábado. */
  weekday: number
  from: LocalTime
  to: LocalTime
}
