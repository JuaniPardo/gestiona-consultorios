import { createTheme, type CSSVariablesResolver, type MantineThemeOverride } from '@mantine/core'
import type { Branding } from '../organization/types'
import { buildScale, ensureContrast, mix, readableOn } from './colors'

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

/**
 * Colores con significado (éxito, advertencia, error, información). Son iguales
 * en todas las marcas para que un aviso se lea igual en cualquier consultorio.
 */
const STATUS = {
  success: buildScale('#2F7550'),
  warning: buildScale('#9A5B00'),
  danger: buildScale('#B3372F'),
  info: buildScale('#2C6590'),
}

export function buildTheme(branding: Branding): MantineThemeOverride {
  const primary = ensureContrast(branding.colors.primary, '#FFFFFF')
  return createTheme({
    primaryColor: 'brand',
    primaryShade: 6,
    colors: { brand: buildScale(primary), ...STATUS },
    white: branding.colors.surface,
    black: branding.colors.text,
    fontFamily: branding.fonts.body,
    headings: { fontFamily: branding.fonts.heading, fontWeight: '600' },
    spacing: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '32px' },
    radius: { sm: '6px', md: '10px', lg: '12px' },
    defaultRadius: 'md',
    cursorType: 'pointer',
    components: {
      // 44 px de alto táctil; 16 px de letra evita el zoom de iOS al enfocar.
      Button: { defaultProps: { size: 'md' } },
      ActionIcon: { defaultProps: { size: 44, variant: 'subtle' } },
      TextInput: { defaultProps: { size: 'md' } },
      Textarea: { defaultProps: { size: 'md' } },
      Select: { defaultProps: { size: 'md' } },
      NativeSelect: { defaultProps: { size: 'md' } },
    },
  })
}

/** Variables propias `--gc-*` para los módulos CSS. */
export const buildVariables =
  (branding: Branding): CSSVariablesResolver =>
  () => {
    const c = branding.colors
    return {
      variables: {
        '--gc-background': c.background,
        '--gc-surface': c.surface,
        '--gc-soft': c.soft,
        '--gc-soft-light': mix(c.soft, c.surface, 0.65),
        '--gc-divider': c.divider,
        '--gc-accent': c.accent,
        '--gc-text': c.text,
        '--gc-text-muted': ensureContrast(mix(c.text, c.background, 0.35), c.background),
        '--gc-nav': c.navigation,
        '--gc-nav-text': readableOn(c.navigation),
        '--gc-nav-muted': mix(readableOn(c.navigation), c.navigation, 0.3),
      },
      light: { '--mantine-color-body': c.background, '--mantine-color-dimmed': 'var(--gc-text-muted)' },
      dark: {},
    }
  }
