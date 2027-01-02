import { devices, expect, test, type Page } from '@playwright/test'

const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 15']
const ACCOUNT = 'consultorio.prueba@example.com'
const SCREEN = '/o/corvera/google-calendar'

async function signIn(page: Page, email: string) {
  await page.goto(SCREEN)
  await page.getByLabel('Correo').fill(email)
  await page.locator('input[name="password"]').fill(process.env.AUTH_LOCAL_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Ingresar' }).click()
}

test('la titular conecta su Google Calendar y los turnos se copian solos', async ({ browser }) => {
  const phone = await (await browser.newContext(iphone)).newPage()
  await signIn(phone, 'patricia@corvera.test')
  await expect(phone.getByRole('radio', { name: 'María F. · Pendiente' })).toBeChecked()
  await phone.screenshot({ path: 'test-results/conectar-iphone.png', fullPage: true })

  await phone.getByRole('button', { name: 'Conectar con Google' }).click()
  await phone.getByRole('link', { name: 'Cancelar' }).click()
  await expect(phone.getByRole('alert')).toContainText('No se cambió nada')

  await phone.getByRole('button', { name: 'Conectar con Google' }).click()
  await phone.getByRole('link', { name: ACCOUNT }).click()
  await expect(phone.getByText(`Cuenta ${ACCOUNT}`)).toBeVisible()
  await expect(phone.getByRole('status')).toContainText('Todos los turnos están al día')
  expect(new URL(phone.url()).search).toBe('')

  // Un turno nuevo llega a Google sin tocar nada más. Un martes dentro de tres a cuatro semanas.
  const date = new Date(Date.now() + 21 * 86_400_000)
  while (date.getUTCDay() !== 2) date.setUTCDate(date.getUTCDate() + 1)
  const day = `/o/corvera/agenda?fecha=${date.toISOString().slice(0, 10)}`
  await phone.goto(day)
  await phone.getByRole('button', { name: /^Libre/ }).last().click()
  const name = `Zoe ${Date.now().toString().slice(-6)}`
  await phone.getByRole('dialog').getByLabel('¿Qué anotamos?').fill(name)
  const saved = phone.waitForResponse((r) => r.url().endsWith('/appointments') && r.request().method() === 'POST')
  await phone.getByRole('dialog').getByRole('button', { name: /^Agendar/ }).click()
  const { id } = (await (await saved).json()) as { id: string }
  await expect(phone.getByRole('dialog')).toHaveCount(0)
  // El enlace que queda en el evento abre el turno.
  await phone.goto(`${day}&turno=${id}`)
  await expect(phone.getByRole('dialog')).toContainText(name)
  await expect(phone.getByRole('dialog')).toContainText('Al día con Google Calendar')
  await phone.keyboard.press('Escape')
  await expect(phone.getByRole('dialog')).toHaveCount(0)

  const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await signIn(desk, 'patricia@corvera.test')
  await expect(desk.getByText(`Cuenta ${ACCOUNT}`)).toBeVisible()
  await desk.screenshot({ path: 'test-results/conectado-macbook.png' })
  await desk.getByRole('button', { name: 'Desconectar' }).click()
  await desk.getByRole('alert').getByRole('button', { name: 'Desconectar' }).click()
  await expect(desk.getByRole('button', { name: 'Conectar con Google' })).toBeVisible()
})
