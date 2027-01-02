import { devices, expect, test, type Page } from '@playwright/test'

/** La API que usa el Supabase falso. Ver playwright.api.config.ts. */
const APP = 'http://localhost:8788'
const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 15']
const INVITED = 'medica.invitada@example.com'

const withGoogle = async (page: Page, choice: string) => {
  await page.getByRole('button', { name: 'Continuar con Google' }).click()
  await page.getByRole('link', { name: choice }).click()
}

test('la titular invita por correo y la médica entra con Google desde el iPhone', async ({ browser }) => {
  const phone = await (await browser.newContext(iphone)).newPage()
  // Sin invitación no entra, y cancelar en Google no rompe nada.
  await phone.goto(`${APP}/o/corvera/pacientes`)
  await withGoogle(phone, 'Cancelar')
  await expect(phone.getByRole('alert')).toContainText('No se completó')
  await withGoogle(phone, INVITED)
  await expect(phone.getByRole('alert')).toContainText(`${INVITED} no tiene acceso`)
  await phone.screenshot({ path: 'test-results/ingreso-iphone.png' })

  const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await desk.goto('/')
  await expect(desk.getByLabel('Correo')).toBeVisible()
  await expect(desk.getByRole('button', { name: 'Continuar con Google' })).toHaveCount(0)
  await desk.getByLabel('Correo').fill('patricia@corvera.test')
  await desk.locator('input[name="password"]').fill(process.env.AUTH_LOCAL_PASSWORD ?? '')
  await desk.getByRole('button', { name: 'Ingresar' }).click()
  await desk.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Más' }).click()
  await desk.getByRole('link', { name: 'Ver e invitar' }).click()
  await desk.getByRole('button', { name: 'Invitar' }).click()
  await expect(desk.getByText('Elegí al menos un rol')).toBeVisible()
  await desk.getByLabel('Correo de Google').fill(INVITED)
  await desk.getByRole('checkbox', { name: 'Médica' }).check()
  await desk.getByRole('button', { name: 'Invitar' }).click()
  await expect(desk.getByRole('status').filter({ hasText: 'Invitación lista' })).toContainText(INVITED)
  await expect(desk.getByRole('button', { name: `Cancelar la invitación de ${INVITED}` })).toBeVisible()
  await desk.screenshot({ path: 'test-results/equipo-macbook.png', fullPage: true })

  // Entra a la pantalla que había abierto al principio.
  await phone.goto(`${APP}/o/corvera/pacientes`)
  await withGoogle(phone, INVITED)
  await expect(phone.getByLabel('Buscar pacientes')).toBeVisible()
  expect(new URL(phone.url()).search).toBe('')
  await phone.reload()
  await expect(phone.getByLabel('Buscar pacientes')).toBeVisible()

  // Suspenderla corta el acceso.
  await desk.reload()
  await desk.getByRole('button', { name: 'Suspender a Lucía Invitada' }).click()
  await expect(desk.getByRole('button', { name: 'Devolver acceso a Lucía Invitada' })).toBeVisible()
  await phone.reload()
  await expect(phone.getByText('No tenés acceso')).toBeVisible()
})
