import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { resolveBranding } from '@/core/theme/branding'
import { CORVERA } from '@/mocks/seed/corvera'
import { BrandMark } from './BrandMark'

it('muestra el logo de la institución y, sin logo, solo su nombre', () => {
  const { container, rerender } = render(<BrandMark branding={CORVERA.branding} onDark />)
  expect(screen.getByRole('img', { name: 'Dra. Patricia Corvera' })).toHaveAttribute('src', '/brands/corvera/logo-fondo-oscuro.png')
  rerender(<BrandMark branding={resolveBranding({ displayName: 'Otra', monogram: 'O' })} onDark />)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('Otra')).toBeInTheDocument()
})

it('el icono de la pestaña no queda en otra institución', () => {
  document.head.innerHTML = '<link rel="icon" href="/icons/favicon.svg">'
  const icon = () => document.querySelector('link')!.getAttribute('href')
  const { rerender } = render(<BrandProvider branding={CORVERA.branding}>{null}</BrandProvider>)
  expect(icon()).toBe('/brands/corvera/favicon.png')
  rerender(<BrandProvider branding={{ displayName: 'Otra' }}>{null}</BrandProvider>)
  expect(icon()).toMatch(/\/icons\/favicon\.svg$/)
})
