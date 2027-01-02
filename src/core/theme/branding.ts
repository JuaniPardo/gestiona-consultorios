import type { Branding } from '../organization/types'

const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'

/** Se usa antes de entrar y cuando a una organización le falta un dato de marca. */
export const NEUTRAL_BRANDING: Branding = {
  displayName: 'Gestión de consultorios',
  monogram: 'G',
  colors: {
    primary: '#3D4F5C',
    navigation: '#27323A',
    accent: '#8A9BA8',
    soft: '#DDE2E6',
    background: '#F6F7F8',
    surface: '#FFFFFF',
    text: '#25292C',
    divider: '#E3E6E8',
  },
  fonts: { heading: SYSTEM_FONT, body: SYSTEM_FONT },
}

/** Marca incompleta, tal como puede llegar de la configuración. */
export type PartialBranding = Partial<Omit<Branding, 'colors' | 'fonts'>> & {
  colors?: Partial<Branding['colors']>
  fonts?: Partial<Branding['fonts']>
}

export const resolveBranding = (branding?: PartialBranding): Branding => ({
  ...NEUTRAL_BRANDING,
  ...branding,
  colors: { ...NEUTRAL_BRANDING.colors, ...branding?.colors },
  fonts: { ...NEUTRAL_BRANDING.fonts, ...branding?.fonts },
})
