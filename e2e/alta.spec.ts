import { enter, expect, openNav, sheet, test } from './demo'

test('crear una paciente: los resultados no corren el botón mientras se lo toca', async ({ page }) => {
  await enter(page)
  await openNav(page, 'Agendar')
  await sheet(page).getByLabel('¿Qué anotamos?').fill('Zulma')
  const create = sheet(page).getByRole('button', { name: 'Crear paciente «Zulma»' })
  await create.hover()
  await page.mouse.down()
  await expect(sheet(page).getByText('No hay fichas que coincidan.')).toBeVisible()
  await page.mouse.up()
  await expect(sheet(page).getByLabel('Nombre')).toHaveValue('Zulma')
})
