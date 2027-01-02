import { enter, expect, failNextWrite, isPhone, openNav, sheet, test } from './demo'

/** Lo que la guía marca como crítico: identidad, pérdida de lo escrito, doble reserva y exposición entre roles. */

const startBooking = async (page: Parameters<typeof enter>[0], text: string) => {
  await openNav(page, 'Agendar')
  await sheet(page).getByLabel('¿Qué anotamos?').fill(text)
}
const closeSheet = async (page: Parameters<typeof enter>[0]) => {
  await sheet(page).getByRole('button', { name: 'Cerrar' }).click()
  await expect(sheet(page)).toBeHidden()
}

test.describe('identidad', () => {
  test('agendar desde una ficha nunca hereda la reserva a medias de otra persona', async ({ page }) => {
    await enter(page)
    await startBooking(page, 'Zulma Botox')
    await closeSheet(page)
    await page.goto('/o/corvera/pacientes/pat_001')
    await page.getByRole('main').getByRole('button', { name: 'Agendar' }).click()
    const question = page.getByRole('dialog', { name: 'Tenés otra reserva sin terminar' })
    await question.getByRole('button', { name: 'Descartarla y agendar' }).click()
    await expect(sheet(page).getByText('María Fernández')).toBeVisible()
    await expect(sheet(page).getByLabel('Anotación')).toHaveValue('')
  })

  test('avisa si la paciente ya tiene turno ese día al completar datos', async ({ page }) => {
    await enter(page)
    await page.goto('/o/corvera/agenda?fecha=2027-01-11')
    for (const text of ['María Botox', 'Carla labios']) {
      await page.getByRole('button', { name: new RegExp(text) }).click()
      await sheet(page).getByRole('button', { name: 'Completar datos' }).click()
      await sheet(page).getByRole('textbox', { name: 'Paciente' }).fill('50123456')
      await sheet(page).getByRole('button', { name: /María Fernández.*3456/ }).click()
      await sheet(page).getByRole('button', { name: 'Guardar', exact: true }).click()
      if (text === 'Carla labios') {
        await expect(sheet(page).getByText(/María Fernández ya tiene turno ese día: 09:00/)).toBeVisible()
        await sheet(page).getByRole('button', { name: 'Guardar igual' }).click()
      }
      await expect(sheet(page).getByText('Falta elegir', { exact: false })).toBeHidden()
      await expect(sheet(page).getByRole('link', { name: 'Abrir historia' })).toBeVisible()
      await closeSheet(page)
    }
  })

  test('lo elegido en la tabla no tapa a la paciente vinculada después desde la agenda', async ({ page }) => {
    await enter(page)
    await page.goto('/o/corvera/agenda/completar?fecha=2027-01-11')
    const field = page.getByLabel('Paciente de 09:00, María Botox')
    await field.click()
    await page.getByRole('option', { name: /María Flores/ }).click()
    await expect(field).toHaveValue('María Flores')
    await page.goto('/o/corvera/agenda?fecha=2027-01-11')
    await page.getByRole('button', { name: /María Botox/ }).click()
    await sheet(page).getByRole('button', { name: 'Completar datos' }).click()
    await sheet(page).getByRole('button', { name: /María Fernández.*3456/ }).click()
    await sheet(page).getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(sheet(page).getByRole('link', { name: 'Abrir historia' })).toBeVisible()
    await page.goto('/o/corvera/agenda/completar?fecha=2027-01-11')
    await expect(field).toHaveValue('María Fernández')
  })
})

test.describe('lo escrito no se pierde', () => {
  test('una edición del turno a medias sobrevive al cierre de la app', async ({ page }) => {
    await enter(page)
    await page.goto('/o/corvera/agenda?fecha=2027-01-11')
    await page.getByRole('button', { name: /María Botox/ }).click()
    await sheet(page).getByRole('button', { name: 'Completar datos' }).click()
    await sheet(page).getByLabel('Observación administrativa').fill('Llega diez minutos tarde')
    await page.reload()
    await page.getByRole('button', { name: /María Botox/ }).click()
    await expect(sheet(page).getByLabel('Observación administrativa')).toHaveValue('Llega diez minutos tarde')
    await sheet(page).getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(sheet(page).getByText('Llega diez minutos tarde')).toBeVisible()
  })

  test('cerrar sin querer un texto clínico lo conserva, pero no en el dispositivo', async ({ page }) => {
    await enter(page)
    await page.goto('/o/corvera/pacientes/pat_001?ver=plan')
    await page.getByRole('button', { name: 'Agregar paso' }).click()
    await sheet(page).getByLabel('Nota').fill('Prefiere esperar al otoño')
    await closeSheet(page)
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('otoño')
    await page.getByRole('button', { name: 'Agregar paso' }).click()
    await expect(sheet(page).getByLabel('Nota')).toHaveValue('Prefiere esperar al otoño')
  })

  test('sin respuesta al reservar, reintentar deja un solo turno', async ({ page }) => {
    await enter(page)
    await failNextWrite(page, 'Se guarda, pero se corta la conexión antes de avisar')
    await page.goto('/o/corvera/agenda?fecha=2027-01-13')
    await startBooking(page, 'Zulma Botox')
    await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').first().click()
    await sheet(page).getByRole('button', { name: /^Agendar/ }).click()
    await expect(sheet(page).getByText('No sabemos si se guardó')).toBeVisible()
    await page.goto('/')
    await sheet(page).getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByText('Turno guardado')).toBeVisible()
    await expect(page.getByRole('button', { name: /Zulma Botox/ })).toHaveCount(1)
  })

  test('si la app se cierra mientras guarda, al volver no se puede duplicar ni cambiar a ciegas', async ({ page }) => {
    await enter(page)
    await page.goto('/o/corvera/agenda?fecha=2027-01-13')
    await startBooking(page, 'Zulma Botox')
    await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').first().click()
    await sheet(page).getByRole('button', { name: /^Agendar/ }).click({ noWaitAfter: true })
    await page.goto('/')
    await expect(sheet(page).getByLabel('¿Qué anotamos?')).toBeDisabled()
    await sheet(page).getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByRole('button', { name: /Zulma Botox/ })).toHaveCount(1)
  })

  test('sin respuesta al crear una paciente, reintentar deja una sola ficha', async ({ page }) => {
    await enter(page)
    await failNextWrite(page, 'Se guarda, pero se corta la conexión antes de avisar')
    await openNav(page, 'Pacientes')
    await page.getByRole('button', { name: 'Crear paciente' }).click()
    await sheet(page).getByLabel('Nombre').fill('Zulma')
    await sheet(page).getByRole('button', { name: 'Crear paciente' }).click()
    await expect(sheet(page).getByLabel('Nombre')).toBeDisabled()
    await sheet(page).getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByRole('heading', { name: 'Zulma' })).toBeVisible()
    await openNav(page, 'Pacientes')
    await page.getByLabel('Buscar pacientes').fill('Zulma')
    await expect(page.getByText('1 paciente', { exact: true })).toBeVisible()
  })

  test('un turno arrastrado a la franja de todo el día vuelve a su hora', async ({ page }) => {
    test.skip(isPhone(page), 'En el iPhone los turnos se mueven desde su panel')
    await enter(page)
    await page.goto('/o/corvera/agenda/semana?fecha=2027-01-11')
    const event = page.locator('.fc-timegrid-event', { hasText: 'María Botox' })
    await event.waitFor()
    const from = (await event.boundingBox())!
    const to = (await page.locator('.fc-daygrid-day').nth(2).boundingBox())!
    await page.mouse.move(from.x + 20, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(from.x + 30, from.y - 20, { steps: 5 })
    await page.mouse.move(to.x + 20, to.y + 10, { steps: 10 })
    await page.mouse.up()
    await expect(event).toHaveCount(1)
    await expect(event).toBeVisible()
  })
})

test.describe('cada cuenta ve solo lo suyo', () => {
  test('cambiar de cuenta no arrastra la reserva a medias', async ({ page }) => {
    await enter(page)
    await startBooking(page, 'Zulma Botox')
    await closeSheet(page)
    await expect(page.getByText('Tenés una reserva sin terminar')).toBeVisible()
    await openNav(page, 'Más')
    await page.getByRole('button', { name: /^Sofía/ }).click()
    await expect(page.getByText('Próximo turno:')).toBeVisible()
    await expect(page.getByText('Zulma Botox')).toBeHidden()
  })

  test('restablecer la demo descarta la reserva a medias', async ({ page }) => {
    await enter(page)
    await startBooking(page, 'Zulma Botox')
    await closeSheet(page)
    await openNav(page, 'Más')
    await page.getByRole('button', { name: 'Restablecer demo' }).click()
    await page.getByRole('button', { name: 'Borrar y restablecer' }).click()
    await expect(page.getByText('La demo volvió')).toBeVisible()
    await openNav(page, 'Agenda')
    await expect(page.getByText('Próximo turno:')).toBeVisible()
    await expect(page.getByText('Zulma Botox')).toBeHidden()
  })

  test('entrar con otra cuenta en otra pestaña cierra la historia que estaba abierta', async ({ page, context }) => {
    await enter(page)
    await page.goto('/o/corvera/pacientes/pat_001')
    await expect(page.getByRole('heading', { name: 'La última vez' })).toBeVisible()
    const other = await context.newPage()
    await other.goto('/o/corvera/mas')
    await other.getByRole('button', { name: /^Sofía/ }).click()
    await expect(page.getByRole('heading', { name: 'Datos administrativos' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'La última vez' })).toBeHidden()
  })

  for (const name of ['Sofía', 'Marta'] as const) {
    test(`${name} ve la ficha administrativa, sin historia ni títulos privados`, async ({ page }) => {
      await enter(page, name)
      await page.goto('/o/corvera/pacientes/pat_001?ver=plan')
      await expect(page.getByRole('heading', { name: 'Datos administrativos' })).toBeVisible()
      for (const private_ of ['La última vez', 'Cronología', 'Plan']) {
        await expect(page.getByRole('heading', { name: private_ })).toBeHidden()
      }
      await page.goto('/o/corvera/agenda?fecha=2027-01-12')
      await expect(page.getByText('Compromiso').first()).toBeVisible()
      await expect(page.getByText('natación')).toBeHidden()
    })
  }

  test('la cuenta de plataforma no entra a la agenda ni con la dirección', async ({ page }) => {
    await enter(page, 'Juan')
    await page.goto('/o/corvera/pacientes/pat_001')
    await expect(page.getByText('No tenés acceso a esta sección')).toBeVisible()
    await expect(page.getByText('María')).toBeHidden()
  })
})

test('seña: recepción la anota al agendar, se ve en la agenda y se puede quitar', async ({ page }) => {
  await enter(page, 'Sofía')
  await startBooking(page, 'Zulma')
  await sheet(page).getByLabel('Ya dejó la seña').check()
  const amount = sheet(page).getByLabel('Monto de la seña')
  await amount.fill('cien')
  await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').last().click()
  await sheet(page).getByRole('button', { name: /^Agendar/ }).click()
  await expect(sheet(page).getByText('Escribí solo el importe')).toBeVisible()
  await amount.fill('150')
  await sheet(page).getByRole('button', { name: /^Agendar/ }).click()
  await expect(page.getByText('Turno guardado')).toBeVisible()
  const card = page.getByRole('button', { name: /^Zulma/ })
  await expect(card).toContainText(/Señado Bs\s?150/)
  await card.click()
  await sheet(page).getByRole('button', { name: 'Cambiar la seña' }).click()
  await expect(amount).toHaveValue('150')
  await amount.fill('1.200,50')
  await sheet(page).getByRole('button', { name: 'Guardar' }).click()
  await expect(sheet(page).getByText(/Señado Bs\s?1\.?200,50/)).toBeVisible()
  await sheet(page).getByRole('button', { name: 'Cambiar la seña' }).click()
  await sheet(page).getByRole('button', { name: 'Quitar la seña' }).click()
  await expect(sheet(page).getByRole('button', { name: 'Anotar seña' })).toBeVisible()
  await closeSheet(page)
  await expect(card).toContainText('Sin seña')
})
