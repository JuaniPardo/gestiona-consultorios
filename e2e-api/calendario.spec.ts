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

test('la titular conecta su Google Calendar y los turnos van y vienen', async ({ browser }) => {
  // Espera dos veces lo mínimo entre lecturas de Google.
  test.setTimeout(120_000)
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

  // Lo que anota en Google aparece para completar, y un cambio distinto en los dos lados se pregunta.
  const google = 'http://localhost:8790/prueba/evento'
  const iso = date.toISOString().slice(0, 10)
  const at = (time: string) => ({ dateTime: `${iso}T${time}:00-04:00` })
  const note = (event: object) => fetch(google, { method: 'POST', body: JSON.stringify({ owner: ACCOUNT, ...event }) })
  await note({ summary: `${name} en Google`, start: at('07:00'), end: at('07:30') })
  await note({ summary: 'Mantenimiento de equipos', start: at('07:30'), end: at('08:00') })
  await note({ id: id.replaceAll('-', ''), start: at('08:00'), end: at('08:30') })
  await phone.waitForTimeout(15_000)
  const mac = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await signIn(mac, 'patricia@corvera.test')
  await expect(mac.getByText(`Cuenta ${ACCOUNT}`)).toBeVisible()
  await mac.goto(`/o/corvera/agenda/completar?fecha=${iso}`)
  await expect(mac.getByText(`${name} en Google`)).toBeVisible()
  await expect(mac.getByText('Parece un bloqueo, no una paciente. ¿Qué es?')).toBeVisible()
  await mac.screenshot({ path: 'test-results/completar-desde-google.png' })
  await phone.goto(`${day}&turno=${id}`)
  await expect(phone.getByRole('dialog')).toContainText('de 08:00 a 08:30')

  // Si lo borran en Google estando confirmado, se pregunta antes de cancelar.
  const sheet = phone.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Marcar confirmado' }).click()
  await expect(sheet).toContainText('Confirmado')
  await phone.goto(`${day}&turno=${id}`)
  await expect(sheet).toContainText('Al día con Google Calendar')
  await note({ id: id.replaceAll('-', ''), status: 'cancelled' })
  await phone.waitForTimeout(15_000)
  await phone.goto(day)
  await expect(phone.getByText('Revisar Google')).toBeVisible()
  await phone.goto(`${day}&turno=${id}`)
  await expect(sheet.getByText('Lo borraron en Google')).toBeVisible()
  await phone.screenshot({ path: 'test-results/borrado-en-google-iphone.png' })
  await sheet.getByRole('button', { name: 'Conservar el turno' }).click()
  await expect(sheet.getByText('Lo borraron en Google')).toHaveCount(0)

  const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await signIn(desk, 'patricia@corvera.test')
  await expect(desk.getByText(`Cuenta ${ACCOUNT}`)).toBeVisible()
  await desk.screenshot({ path: 'test-results/conectado-macbook.png' })
  await desk.getByRole('button', { name: 'Desconectar' }).click()
  await desk.getByRole('alert').getByRole('button', { name: 'Desconectar' }).click()
  await expect(desk.getByRole('button', { name: 'Conectar con Google' })).toBeVisible()
})
