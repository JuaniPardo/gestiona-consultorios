import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppRoutes } from '@/app/routes'
import { SessionProvider } from '@/core/auth/SessionProvider'
import type { Session } from '@/core/auth/types'
import { authToken, request } from '@/core/http/client'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { db } from '@/mocks/db'
import { resetDemo } from '@/mocks/seed'
import { DEMO_USERS } from '@/mocks/seed/build'

async function open(userId: string, patientId = 'pat_001', search = '') {
  const result = await request<{ token: string; session: Session }>('/session', { method: 'POST', body: { userId } })
  authToken.set(result.token)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <BrandProvider>
        <MemoryRouter initialEntries={[`/o/corvera/pacientes/${patientId}${search}`]}>
          <SessionProvider>
            <AppRoutes />
          </SessionProvider>
        </MemoryRouter>
      </BrandProvider>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
})
afterEach(cleanup)

describe('ficha de la paciente', () => {
  it('muestra a la médica qué se hizo y qué quedó pendiente', async () => {
    await open(DEMO_USERS.patricia)
    expect(await screen.findByRole('heading', { name: 'María Fernández' })).toBeVisible()
    expect(await screen.findByText('Relleno de labios')).toBeVisible()
    expect(screen.getByText('Acordado, falta hacer').nextSibling).toHaveTextContent('Reevaluar toxina, a los 4 meses')
    expect(screen.getByText('Conversado, sin decidir').nextSibling).toHaveTextContent('Bioestimulador en mejillas')
  })

  it.each([DEMO_USERS.receptionist, DEMO_USERS.owner])('%s ve solo lo administrativo', async (userId) => {
    await open(userId)
    expect(await screen.findByText('Datos administrativos')).toBeVisible()
    for (const text of ['Plan', 'Cronología', 'Alerta', 'La última vez', 'Relleno de labios']) {
      expect(screen.queryByText(text)).not.toBeInTheDocument()
    }
  })

  it('pasa un paso de conversado a acordado sin darlo por hecho', async () => {
    const user = await open(DEMO_USERS.patricia, 'pat_001', '?ver=plan')
    await user.click(await screen.findByRole('button', { name: 'Opciones de Bioestimulador en mejillas' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Pasar a acordado' }))
    await expect.poll(() => screen.queryByRole('heading', { name: 'Conversado, sin decidir' })).toBeNull()
    const agreed = screen.getByRole('heading', { name: 'Acordado, falta hacer' }).parentElement!
    expect(within(agreed).getByText('Bioestimulador en mejillas')).toBeVisible()
  })

  it('agregar exige decir si se conversó o se acordó, y conserva lo escrito si falla', async () => {
    const user = await open(DEMO_USERS.patricia, 'pat_001', '?ver=plan')
    await user.click(await screen.findByRole('button', { name: 'Agregar paso' }))
    await user.type(await screen.findByLabelText('Paso'), 'Peeling')
    await user.click(screen.getByRole('button', { name: 'Agregar al plan' }))
    expect(await screen.findByText('Elegí una opción')).toBeVisible()

    await request('/demo/settings', { method: 'PATCH', body: { nextWrite: 'lost_response' } })
    await user.click(screen.getByLabelText('Lo acordamos'))
    await user.click(screen.getByRole('button', { name: 'Agregar al plan' }))
    expect(await screen.findByText('Todavía no está guardado')).toBeVisible()
    expect(screen.getByLabelText('Paso')).toHaveValue('Peeling')
    await user.click(screen.getByRole('button', { name: 'Agregar al plan' }))
    await expect.poll(() => screen.queryByLabelText('Paso')).toBeNull()
    expect(await db.planRevisions.where('[organizationId+patientId]').equals(['org_corvera', 'pat_001']).count()).toBe(4)
  })

  it('sin relación asistencial pide un motivo antes de abrir la historia', async () => {
    await db.patients.add({
      id: 'pat_nueva', organizationId: 'org_corvera', firstName: 'Nueva', createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z', version: 1,
    })
    const user = await open(DEMO_USERS.patricia, 'pat_nueva')
    await user.type(await screen.findByLabelText('Motivo'), 'Consulta sin turno')
    await user.click(screen.getByRole('button', { name: 'Abrir historia' }))
    expect(await screen.findByText('Todavía no hay visitas registradas.')).toBeVisible()
  })
})
