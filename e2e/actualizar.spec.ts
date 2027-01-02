import { enter, expect, sheet, test } from './demo'

/** La demo no se actualiza sola: lo que aparece acá lo trajo el botón. */
test('el botón trae lo que se agendó en otra ventana, sin recargar', async ({ page, context }) => {
  await enter(page)
  for (const path of ['agenda?fecha=2027-01-13', 'agenda/semana?fecha=2027-01-11&vista=lista']) {
    const name = path.includes('semana') ? 'Yolanda' : 'Zulma'
    await page.goto(`/o/corvera/${path}`)
    const loaded = path.includes('semana') ? page.getByText(/María Botox/) : page.getByRole('button', { name: /^Libre/ })
    await expect(loaded.first()).toBeVisible()
    await page.evaluate(() => Object.assign(window, { sinRecargar: true }))

    const other = await context.newPage()
    await other.clock.install({ time: '2027-01-06T12:00:00Z' })
    await other.goto('/o/corvera/agenda?fecha=2027-01-13')
    await other.getByRole('button', { name: /^Libre/ }).last().click()
    await sheet(other).getByLabel('¿Qué anotamos?').fill(`${name} Botox`)
    await sheet(other).getByRole('button', { name: /^Agendar/ }).click()
    await expect(other.getByText('Turno guardado')).toBeVisible()
    await other.close()

    await expect(page.getByText(new RegExp(name))).toHaveCount(0)
    await page.getByRole('button', { name: 'Actualizar agenda' }).click()
    await expect(page.getByText(new RegExp(name)).first()).toBeVisible()
    await expect(page.getByText('Agenda actualizada')).toBeAttached()
    expect(await page.evaluate(() => 'sinRecargar' in window)).toBe(true)
  }
})

test('sin conexión avisa y deja a la vista lo que ya estaba', async ({ page, context }) => {
  await enter(page)
  await page.goto('/o/corvera/agenda?fecha=2027-01-11')
  const card = page.getByRole('button', { name: /María Botox/ })
  await expect(card).toBeVisible()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Actualizar agenda' }).click()
  await expect(page.getByText('No se pudo actualizar la agenda')).toBeVisible()
  await expect(card).toBeVisible()
})
