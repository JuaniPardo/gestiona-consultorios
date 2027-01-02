import { test as base, expect, type Page } from '@playwright/test'

/** Miércoles 6 de enero de 2027, 8:00 en el consultorio. Fija los datos de ejemplo. */
const NOW = '2027-01-06T12:00:00Z'

export const test = base.extend({
  page: async ({ page }, provide) => {
    await page.clock.install({ time: NOW })
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    await provide(page)
    expect(problems, 'errores sin atrapar en la página').toEqual([])
  },
})
export { expect }

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700

export async function enter(page: Page, name: 'Patricia' | 'Sofía' | 'Marta' | 'Juan' = 'Patricia') {
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(`^${name} `) }).click()
  await expect(page.getByRole('heading', { name: '¿Con quién querés entrar?' })).toBeHidden()
}

/** Panel abierto: inferior en el iPhone, lateral en la MacBook. */
export const sheet = (page: Page) => page.getByRole('dialog')

/** Barra inferior en el iPhone, menú lateral en la MacBook. */
export const openNav = (page: Page, name: 'Agenda' | 'Pacientes' | 'Agendar' | 'Pendientes' | 'Más') => {
  const nav = page.getByRole('navigation', { name: 'Principal' })
  return (name === 'Agendar' ? nav.getByRole('button', { name }) : nav.getByRole('link', { name })).click()
}

/** Elige una falla en los controles de la demo para el próximo guardado. */
export async function failNextWrite(page: Page, label: string) {
  await openNav(page, 'Más')
  await page.getByLabel(label).click()
  await expect(page.getByLabel(label)).toBeChecked()
}
