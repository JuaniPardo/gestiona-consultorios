import type { LocalTime } from '../time'

export type ModuleKey = 'google_calendar' | 'icloud_calendar' | 'whatsapp' | 'follow_ups' | 'clinical'

/**
 * Archivos de marca, como rutas dentro de `public/`. El que falte se reemplaza por
 * el nombre escrito o el icono neutro, nunca por el de otra institución.
 */
export interface BrandAssets {
  /** Logo completo para fondos claros. */
  logoOnLight?: string
  /** Logo completo para fondos oscuros. */
  logoOnDark?: string
  /** Símbolo solo, para espacios chicos. */
  isotypeOnLight?: string
  isotypeOnDark?: string
  /** Icono de la pestaña del navegador. */
  favicon?: string
}

/** Marca por organización. Todo campo ausente cae en el tema neutro. */
export interface Branding {
  displayName: string
  tagline?: string
  /** Una o dos letras para el isotipo si no hay imagen. */
  monogram: string
  assets?: BrandAssets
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
