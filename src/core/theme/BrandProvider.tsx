import { MantineProvider } from '@mantine/core'
import { useEffect, useMemo, type ReactNode } from 'react'
import { buildTheme, buildVariables, resolveBranding, type PartialBranding } from './theme'

/** Aplica la marca de la organización activa. Sin marca, usa el tema neutro. */
export function BrandProvider({ branding, children }: { branding?: PartialBranding; children: ReactNode }) {
  const brand = useMemo(() => resolveBranding(branding), [branding])
  const theme = useMemo(() => buildTheme(brand), [brand])
  const resolver = useMemo(() => buildVariables(brand), [brand])

  useEffect(() => {
    document.title = `${brand.displayName} · Demo`
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', brand.colors.background)
  }, [brand])

  return (
    <MantineProvider
      // jsdom no calcula posiciones: sin esto, Mantine oculta los menús al creer que su botón no se ve.
      env={import.meta.env.MODE === 'test' ? 'test' : 'default'}
      theme={theme}
      cssVariablesResolver={resolver}
      forceColorScheme="light"
    >
      {children}
    </MantineProvider>
  )
}
