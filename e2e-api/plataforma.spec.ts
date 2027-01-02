import { devices, expect, test, type Page } from '@playwright/test'
import pg from 'pg'

/** La API que usa el Supabase falso. Ver playwright.api.config.ts. */
const APP = 'http://localhost:8788'
const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 15']
const macbook = { viewport: { width: 1440, height: 900 } }

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('Correo').fill(email)
  await page.locator('input[name="password"]').fill(process.env.AUTH_LOCAL_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Ingresar' }).click()
}

async function withGoogle(page: Page, email: string) {
  await page.goto(APP)
  await page.getByRole('button', { name: 'Continuar con Google' }).click()
  await page.getByRole('link', { name: email }).click()
}

/** Lo mismo que se corre una sola vez en el editor SQL de Supabase. */
async function setAdmin(email: string) {
  const client = new pg.Client({ connectionString: process.env.ADMIN_DATABASE_URL })
  await client.connect()
  await client.query('SELECT app.set_platform_admin($1)', [email]).finally(() => client.end())
}

test('la administración general crea un consultorio, la titular entra desde su iPhone y al suspenderlo pierde el acceso', async ({ browser }) => {
  const email = 'titular.nueva@example.com'
  const name = `Estética Aurora ${Date.now().toString().slice(-5)}`
  const desk = await (await browser.newContext(macbook)).newPage()
  await signIn(desk, 'juan@plataforma.test')
  await expect(desk.getByRole('heading', { name: 'Administración general' })).toBeVisible()
  await desk.getByRole('button', { name: 'Crear e invitar' }).click()
  await expect(desk.getByText('Escribí el nombre del consultorio')).toBeVisible()
  await desk.getByLabel('Nombre del consultorio').fill(name)
  await desk.getByLabel('Correo de Google').fill('equivocada@example.com')
  await desk.getByRole('button', { name: 'Crear e invitar' }).click()
  await expect(desk.getByRole('status').filter({ hasText: 'Invitación lista' })).toBeVisible()

  const row = desk.getByRole('listitem').filter({ hasText: name })
  await row.getByRole('button', { name: 'Cambiar invitación' }).click()
  await row.getByLabel('Correo de Google').fill(email)
  await row.getByRole('button', { name: 'Invitar', exact: true }).click()
  await expect(row.getByRole('status')).toContainText(email)
  await row.getByRole('button', { name: 'Listo' }).click()
  await expect(desk.getByText('equivocada@example.com')).toHaveCount(0)
  await expect(row).toContainText(`Invitación a ${email} · Sin aceptar`)
  await desk.screenshot({ path: 'test-results/plataforma-macbook.png', fullPage: true })

  const phone = await (await browser.newContext(iphone)).newPage()
  await withGoogle(phone, email)
  await expect(phone.getByRole('navigation', { name: 'Principal' })).toBeVisible()
  // Un martes próximo: empieza con horario de atención, sin que nadie lo cargue.
  const date = new Date(Date.now() + 7 * 86_400_000)
  while (date.getUTCDay() !== 2) date.setUTCDate(date.getUTCDate() + 1)
  await phone.goto(`${APP}${new URL(phone.url()).pathname}?fecha=${date.toISOString().slice(0, 10)}`)
  await expect(phone.getByRole('button', { name: /^Libre/ }).first()).toBeVisible()
  await phone.screenshot({ path: 'test-results/consultorio-nuevo-iphone.png' })

  await desk.reload()
  await expect(row).toContainText(`Titular: Valeria Nueva · ${email}`)
  await expect(row.getByRole('button', { name: /invita/i })).toHaveCount(0)
  await expect(row.getByRole('link', { name: 'Entrar' })).toHaveCount(0)
  await row.getByRole('button', { name: 'Suspender' }).click()
  await row.getByRole('button', { name: 'Suspender consultorio' }).click()
  await expect(row).toContainText('Suspendido')
  await phone.reload()
  await expect(phone.getByText('No tenés acceso')).toBeVisible()
  await row.getByRole('button', { name: 'Reactivar' }).click()
  await expect(row).not.toContainText('Suspendido')
  await phone.reload()
  await expect(phone.getByRole('navigation', { name: 'Principal' })).toBeVisible()
})

test('una titular que no atiende ve qué falta en vez de una agenda que nunca carga', async ({ browser }) => {
  const email = 'titular.sola@example.com'
  const desk = await (await browser.newContext(macbook)).newPage()
  await signIn(desk, 'juan@plataforma.test')
  await desk.getByLabel('Nombre del consultorio').fill(`Consultorio Sola ${Date.now().toString().slice(-5)}`)
  await desk.getByLabel('Correo de Google').fill(email)
  await desk.getByLabel('También atiende pacientes').uncheck()
  await desk.getByRole('button', { name: 'Crear e invitar' }).click()
  await expect(desk.getByRole('status').filter({ hasText: 'Invitación lista' })).toBeVisible()
  await withGoogle(desk, email)
  await expect(desk.getByRole('heading', { name: 'Todavía no hay quien atienda' })).toBeVisible()
  await desk.getByRole('link', { name: 'Invitar' }).click()
  await expect(desk.getByRole('heading', { name: 'Equipo' })).toBeVisible()
})

test('quien pasa a administrar la plataforma empieza ahí y conserva su consultorio', async ({ browser }) => {
  await setAdmin('marta@corvera.test')
  try {
    const phone = await (await browser.newContext(iphone)).newPage()
    await signIn(phone, 'marta@corvera.test')
    await expect(phone.getByRole('heading', { name: 'Administración general' })).toBeVisible()
    await phone.screenshot({ path: 'test-results/plataforma-iphone.png', fullPage: true })
    await phone.getByRole('link', { name: /^Entrar/ }).click()
    await phone.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Más' }).click()
    await phone.getByRole('link', { name: 'Ver los consultorios' }).click()
    await expect(phone.getByRole('heading', { name: 'Administración general' })).toBeVisible()
    // La cuenta de ejemplo ya no entra.
    const old = await (await browser.newContext(macbook)).newPage()
    await signIn(old, 'juan@plataforma.test')
    await expect(old.getByText('No tenés acceso')).toBeVisible()
  } finally {
    await setAdmin('juan@plataforma.test')
  }
})
