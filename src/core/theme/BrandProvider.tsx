import { MantineProvider } from '@mantine/core'
import { useEffect, useMemo, type ReactNode } from 'react'
import { IS_DEMO } from '../mode'
import { buildTheme, buildVariables, resolveBranding, type PartialBranding } from './theme'

/** Aplica la marca de la organización activa. Sin marca, usa el tema neutro. */
export function BrandProvider({ branding, children }: { branding?: PartialBranding; children: ReactNode }) {
  const brand = useMemo(() => resolveBranding(branding), [branding])
  const theme = useMemo(() => buildTheme(brand), [brand])
  const resolver = useMemo(() => buildVariables(brand), [brand])

  useEffect(() => {
    document.title = IS_DEMO ? `${brand.displayName} · Demo` : brand.displayName
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', brand.colors.background)
  }, [brand])

  return (
    <MantineProvider theme={theme} cssVariablesResolver={resolver} forceColorScheme="light">
      {children}
    </MantineProvider>
  )
}
