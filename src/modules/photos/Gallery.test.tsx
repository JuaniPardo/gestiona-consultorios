import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { CORVERA } from '@/mocks/seed/corvera'
import { Gallery } from './components/Gallery'
import type { PhotoRecord } from './types'

vi.mock('@/core/auth/SessionProvider', () => ({ useOrganization: () => ({ organization: CORVERA, can: () => true }) }))

const record: PhotoRecord = {
  visits: [{ id: 'v1', occurredAt: '2026-11-27T19:00:00Z', reason: 'Otra visita', procedures: [], open: false }],
  photos: [], voidedPhotos: [], decisions: [], copies: [],
}

it('mientras no conoce la visita pedida no ofrece tomar fotos en otra', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BrandProvider>
        <MemoryRouter initialEntries={['/?visita=recien_abierta']}>
          <Routes>
            <Route path="/" element={<Gallery patientId="p" record={record} refreshing />} />
          </Routes>
        </MemoryRouter>
      </BrandProvider>
    </QueryClientProvider>,
  )
  expect(screen.getByRole('status')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Tomar fotos' })).toBeNull()
})
