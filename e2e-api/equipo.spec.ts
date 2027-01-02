import { devices, expect, test, type Browser, type Page } from '@playwright/test'

const PASSWORD = process.env.AUTH_LOCAL_PASSWORD ?? ''
const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 15']
const macbook = { viewport: { width: 1440, height: 900 } }

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Correo').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.getByRole('button', { name: 'Ingresar' }).click()
}

async function open(browser: Browser, options: object, email: string): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage()
  await page.goto('/')
  await signIn(page, email)
  await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible()
  return page
}

const sheet = (page: Page) => page.getByRole('dialog')
const nav = (page: Page) => page.getByRole('navigation', { name: 'Principal' })

test('la médica agenda con seña desde el iPhone y recepción lo ve en la MacBook', async ({ browser }) => {
  const phone = await open(browser, iphone, 'patricia@corvera.test')
  const desk = await open(browser, macbook, 'sofia@corvera.test')
  const name = `Zulma ${Date.now().toString().slice(-6)}`

  // Un martes dentro de dos a tres semanas: siempre se atiende y queda lugar.
  const date = new Date(Date.now() + 14 * 86_400_000)
  while (date.getUTCDay() !== 2) date.setUTCDate(date.getUTCDate() + 1)
  const day = `/o/corvera/agenda?fecha=${date.toISOString().slice(0, 10)}`
  await phone.goto(day)
  await phone.getByRole('button', { name: /^Libre/ }).last().click()
  await sheet(phone).getByLabel('¿Qué anotamos?').fill(name)
  await sheet(phone).getByLabel('Ya dejó la seña').check()
  await sheet(phone).getByLabel('Monto de la seña').fill('150')
  await sheet(phone).getByRole('button', { name: /^Agendar/ }).click()
  await expect(phone.getByText('Turno guardado')).toBeVisible()
  await expect(phone.getByRole('button', { name: new RegExp(name) })).toContainText(/Señado Bs\s?150/)

  // El mismo día en la otra pantalla, con otra cuenta.
  await desk.goto(day)
  const card = desk.getByRole('button', { name: new RegExp(name) })
  await expect(card).toContainText(/Señado Bs\s?150/)
  await card.click()
  await expect(sheet(desk).getByText(/Google|sincroniz/i)).toHaveCount(0)
  await sheet(desk).getByRole('button', { name: 'Cancelar turno' }).click()
  await sheet(desk).getByRole('alert').getByRole('button', { name: 'Cancelar turno' }).click()
  await expect(card).toHaveCount(0)
})

test('lo que todavía no tiene API no aparece', async ({ browser }) => {
  const page = await open(browser, macbook, 'patricia@corvera.test')
  await expect(nav(page).getByRole('link', { name: 'Pendientes' })).toHaveCount(0)
  await nav(page).getByRole('link', { name: 'Pacientes' }).click()
  await page.getByLabel('Buscar pacientes').fill('5012 3456')
  await page.getByRole('link', { name: /María Fernández/ }).click()
  await expect(page.getByRole('heading', { name: 'Datos administrativos' })).toBeVisible()
  await nav(page).getByRole('link', { name: 'Más' }).click()
  await expect(page.getByText('Probar con otro rol')).toHaveCount(0)
})

test('contraseña incorrecta, ingreso vencido que se renueva solo y salida', async ({ browser }) => {
  const page = await (await browser.newContext(macbook)).newPage()
  // Un enlace directo pide ingresar y después sigue en esa pantalla.
  await page.goto('/o/corvera/pacientes')
  await signIn(page, 'sofia@corvera.test', 'incorrecta')
  await expect(page.getByRole('alert')).toContainText('no son correctos')
  await signIn(page, 'sofia@corvera.test')
  await expect(page.getByLabel('Buscar pacientes')).toBeVisible()

  await page.evaluate(() => localStorage.setItem('gc:token', 'vencido'))
  await page.getByLabel('Buscar pacientes').fill('5012 3456')
  await expect(page.getByRole('link', { name: /María Fernández/ })).toBeVisible()

  await nav(page).getByRole('link', { name: 'Más' }).click()
  await page.getByRole('button', { name: 'Salir' }).click()
  await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible()
  // Sin la cookie, volver a poner un ingreso viejo no alcanza.
  await page.evaluate(() => localStorage.setItem('gc:token', 'vencido'))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible()
})
