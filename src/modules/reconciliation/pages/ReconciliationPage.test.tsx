import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '@/app/App'
import { authToken } from '@/core/http/client'
import { addDays, startOfWeek, today } from '@/core/time'
import { db } from '@/mocks/db'
import { resetDemo } from '@/mocks/seed'
import { CORVERA } from '@/mocks/seed/corvera'

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, () => {}], updateServiceWorker: async () => {} }),
}))

beforeEach(async () => {
  localStorage.clear()
  await resetDemo()
  authToken.set('demo:user_patricia')
  const monday = startOfWeek(addDays(today(CORVERA.timezone), 7))
  window.history.replaceState(null, '', `/o/corvera/agenda/completar?fecha=${monday}`)
  render(<App />)
})

// Por texto y no por rol: jsdom no calcula posiciones y la lista desplegable le parece oculta.
const maria = () => db.appointments.where('id').equals('apt_0001').first()

it('completa una fila solo con el teclado, avanza a la siguiente y permite deshacer', async () => {
  const user = userEvent.setup()
  const field = await screen.findByLabelText('Paciente de 09:00, María Botox')
  await user.click(field)
  expect(await screen.findAllByText(/^María/, { selector: '[role=option] span' })).toHaveLength(4)
  // Lo primero que se escribe reemplaza la búsqueda sugerida.
  await user.keyboard('maria flo')
  expect(field).toHaveValue('maria flo')
  await screen.findByText(/María Flores/, { selector: '[role=option] span' })
  await waitFor(() => expect(screen.queryAllByText(/Fernández/, { selector: '[role=option] span' })).toHaveLength(0))
  await user.keyboard('{ArrowDown}{Enter}')
  expect((await maria())!.patientId).toBeUndefined()

  const row = field.closest('tr')!
  await waitFor(() => expect(within(row).getByRole('button', { name: 'Validar' })).toHaveFocus())
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.getByLabelText('Paciente de 10:00, Carla labios')).toHaveFocus())
  expect(await maria()).toMatchObject({ patientId: 'pat_002', serviceId: 'srv_botox', confirmation: 'not_requested' })

  await user.click(await screen.findByRole('button', { name: /Deshacer: 09:00/ }))
  expect(await screen.findByLabelText('Paciente de 09:00, María Botox')).toHaveValue('')
  expect((await maria())!.patientId).toBeUndefined()
})
