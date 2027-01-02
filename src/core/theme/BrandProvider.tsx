import { MantineProvider } from '@mantine/core'
import { useEffect, useMemo, type ReactNode } from 'react'
import { IS_DEMO } from '../mode'
import { assetUrl } from './assets'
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

  // Cada institución con su icono. Al salir vuelve el neutro que trae index.html.
  const favicon = brand.assets?.favicon
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link || !favicon) return
    const neutral = link.href
    link.href = assetUrl(favicon)
    return () => {
      link.href = neutral
    }
  }, [favicon])

  return (
    <MantineProvider theme={theme} cssVariablesResolver={resolver} forceColorScheme="light">
      {children}
    </MantineProvider>
  )
}
