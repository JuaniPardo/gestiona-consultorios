import { enter, expect, isPhone, openNav, sheet, test } from './demo'

/** Recorridos de la sección 16 de la guía. */

test('U01 · al entrar se ve a quién atiende hoy', async ({ page }) => {
  await enter(page)
  await expect(page.getByRole('heading', { name: 'Hoy' })).toBeVisible()
  await expect(page.getByText('Próximo turno:')).toBeInViewport()
})

test('U02 · ofrecer un horario el miércoles a la tarde y agendar a una paciente conocida', async ({ page }) => {
  await enter(page)
  await page.getByRole('link', { name: 'Disponibilidad' }).click()
  await page.getByRole('button', { name: '14 días' }).click()
  await page.getByRole('button', { name: 'Tarde', exact: true }).click()
  await page.getByLabel('Elegir horarios para compartir').check()
  const slots = page.getByRole('group', { name: 'Miércoles 13 de enero' }).getByRole('button')
  const time = (await slots.first().innerText()).slice(0, 5)
  await slots.first().click()
  await page.getByRole('button', { name: 'Compartir 1 horario' }).click()
  const message = sheet(page).getByLabel('Mensaje')
  await expect(message).toHaveValue(new RegExp(`Miércoles 13 de enero: ${time}`))
  await expect(message).not.toHaveValue(/María|Botox|Compromiso/)
  await sheet(page).getByRole('button', { name: 'Cerrar' }).click()
  await page.getByLabel('Elegir horarios para compartir').uncheck()

  await slots.first().click()
  await sheet(page).getByLabel('¿Qué anotamos?').fill('maria fernandez botox')
  // Dos homónimas: el final del teléfono las distingue.
  await expect(sheet(page).getByRole('button', { name: /^María Fernández/ })).toHaveCount(2)
  await sheet(page).getByRole('button', { name: /María Fernández.*3456/ }).click()
  await sheet(page).getByRole('button', { name: /^Usar Toxina botulínica/ }).click()
  await sheet(page).getByRole('button', { name: /^Agendar/ }).click()

  await expect(page.getByText('Turno guardado')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Miércoles 13 de enero' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: time }).getByRole('button', { name: /María Fernández/ })).toBeVisible()
})

test('U03 · paciente nueva con nombre y teléfono', async ({ page }) => {
  await enter(page)
  await openNav(page, 'Agendar')
  await sheet(page).getByLabel('¿Qué anotamos?').fill('Zulma')
  await sheet(page).getByRole('button', { name: 'Crear paciente «Zulma»' }).click()
  await expect(sheet(page).getByLabel('Nombre')).toHaveValue('Zulma')
  await sheet(page).getByLabel('Teléfono').fill('5099 1122')
  await sheet(page).getByRole('button', { name: 'Crear paciente' }).click()
  await expect(sheet(page).getByText('··· 1122')).toBeVisible()
  await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').last().click()
  await sheet(page).getByRole('button', { name: /^Agendar/ }).click()
  await expect(page.getByText('Turno guardado')).toBeVisible()
  await openNav(page, 'Pacientes')
  await page.getByLabel('Buscar pacientes').fill('50991122')
  await expect(page.getByRole('listitem')).toHaveCount(1)
})

test('U04 · pasar la cita al jueves y deshacer', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/agenda?fecha=2027-01-11')
  await page.getByRole('button', { name: /María Botox/ }).click()
  await sheet(page).getByRole('button', { name: 'Mover' }).click()
  await sheet(page).getByRole('button', { name: 'Otro día' }).click()
  await page.getByRole('button', { name: /^14 (de )?enero/i }).click()
  await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').first().click()
  await sheet(page).getByRole('button', { name: /^Mover a jue 14 ene/ }).click()
  await expect(page.getByText('Turno movido')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Jueves 14 de enero' })).toBeVisible()
  await expect(page.getByRole('button', { name: /María Botox/ })).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(page.getByRole('heading', { name: 'Lunes 11 de enero' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: '09:00' }).getByRole('button', { name: /María Botox/ })).toBeVisible()
})

test('al cambiar de día no se puede tocar un horario del día anterior', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/agenda?fecha=2027-01-11')
  await page.getByRole('button', { name: /María Botox/ }).click()
  await sheet(page).getByRole('button', { name: 'Mover' }).click()
  const slot = sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').first()
  await expect(slot).toBeEnabled()
  await sheet(page).getByRole('button', { name: 'Otro día' }).click()
  const day = page.getByRole('button', { name: /^14 (de )?enero/i })
  await expect(day).toBeVisible()
  // Con el reloj detenido, la respuesta con los horarios del jueves no llega.
  await page.clock.pauseAt('2027-01-06T13:00:00Z')
  await day.click()
  await expect(slot).toBeDisabled()
  await page.clock.resume()
  await slot.click()
  await expect(sheet(page).getByRole('button', { name: /^Mover a jue 14 ene/ })).toBeEnabled()
})

test('U05 · encontrar por teléfono', async ({ page }) => {
  await enter(page)
  await openNav(page, 'Pacientes')
  await page.getByLabel('Buscar pacientes').fill('5012 3456')
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('link', { name: /María Fernández/ }).click()
  await expect(page.getByRole('heading', { name: 'María Fernández' })).toBeVisible()
})

test('U06 · desde la agenda, qué se hizo la última vez y qué quedó pendiente', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/agenda?fecha=2027-01-11')
  await page.getByRole('button', { name: /María Botox/ }).click()
  await sheet(page).getByRole('button', { name: 'Completar datos' }).click()
  await sheet(page).getByRole('button', { name: /María Fernández.*3456/ }).click()
  await sheet(page).getByRole('button', { name: 'Guardar', exact: true }).click()
  await sheet(page).getByRole('link', { name: 'Abrir historia' }).click()
  await expect(page.getByRole('heading', { name: 'La última vez' })).toBeVisible()
  await expect(page.getByText('Qué se hizo').first()).toBeVisible()
  await expect(page.getByText(/^Acordado/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Volver' }).click()
  await expect(page.getByRole('heading', { name: 'Lunes 11 de enero' })).toBeVisible()
})

test('U07 · completar diez reservas e identificar un bloqueo', async ({ page }) => {
  test.slow()
  await enter(page)
  await page.goto('/o/corvera/agenda/completar?fecha=2027-01-11')
  await page.getByRole('button', { name: /Es un bloqueo: 12:00, Mantenimiento láser/ }).click()
  await expect(page.getByText('Clasificado')).toBeVisible()

  const pendingIds = () =>
    page.locator('tr[data-row][data-pending]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-row')!))
  let ids = await pendingIds()
  const start = () => page.locator(`tr[data-row="${ids[0]}"] [data-patient-input]`).click()
  await start()
  for (let done = 0; done < 10; done++) {
    if (!ids.length) {
      await page.getByRole('button', { name: 'Semana siguiente' }).click()
      await expect(page.getByText(/^Lunes 18 de enero/)).toBeVisible()
      ids = await pendingIds()
      await start()
    }
    const row = page.locator(`tr[data-row="${ids.shift()}"]`)
    // Tras cada guardado el foco pasa solo a lo que falta en la fila siguiente, con la lista abierta.
    const patient = row.getByLabel(/^Paciente de/)
    const service = row.getByLabel(/^Servicio de/)
    // También tiene que quedar a la vista: Safari no desplaza la página por su cuenta.
    await expect(row.locator(':focus')).toBeInViewport()
    if (await patient.evaluate((e) => e === document.activeElement)) await page.getByRole('option').first().click()
    await expect(page.getByRole('option', { name: /···/ })).toHaveCount(0)
    if (!(await service.inputValue())) {
      await service.click()
      await page.getByRole('option', { name: 'Control', exact: true }).click()
    }
    await row.getByRole('button', { name: /^Validar/ }).click()
    const both = page.getByRole('button', { name: 'Mantener ambos' })
    await expect(row.getByText('Completo').or(both)).toBeVisible()
    if (await both.isVisible()) await both.click()
    await expect(row.getByText('Completo')).toBeVisible()
  }
  await openNav(page, 'Pacientes')
  await expect(page.getByText('100 pacientes')).toBeVisible()
})

test('U08 · volver del chat con la app cerrada y terminar la reserva', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/agenda?fecha=2027-01-13')
  await openNav(page, 'Agendar')
  await sheet(page).getByLabel('¿Qué anotamos?').fill('Zulma Botox')
  await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').first().click()
  // El iPhone cerró la app: se vuelve a abrir desde el inicio.
  await page.goto('/')
  await expect(sheet(page).getByLabel('¿Qué anotamos?')).toHaveValue('Zulma Botox')
  await sheet(page).getByRole('button', { name: /^Agendar mié 13 ene/ }).click()
  await expect(page.getByText('Turno guardado')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Miércoles 13 de enero' })).toBeVisible()
})

test('U09 · registrar una visita, dejar un control sin fecha de turno y retomarlo', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/pacientes/pat_001')
  await page.getByRole('button', { name: 'Registrar consulta' }).click()
  await page.getByLabel('Motivo').fill('Control de labios')
  await page.getByRole('button', { name: 'Agregar Peeling' }).click()
  await page.getByRole('button', { name: 'Rostro', exact: true }).click()
  await expect(page.getByText(/^Borrador de Patricia, guardado/)).toBeVisible()

  // Se cierra la app a mitad de camino y se retoma desde Pendientes.
  await page.goto('/')
  await openNav(page, 'Pendientes')
  await page.getByRole('link', { name: 'Seguir con la consulta de María Fernández' }).click()
  await expect(page.getByLabel('Motivo')).toHaveValue('Control de labios')
  await expect(page.getByRole('button', { name: 'Rostro', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Cerrar consulta' }).click()
  await sheet(page).getByLabel('Dejar seguimiento').check()
  await sheet(page).getByLabel('Para qué').fill('Ver cómo quedó el labio')
  await sheet(page).getByRole('button', { name: '1 mes' }).click()
  await sheet(page).getByRole('button', { name: 'Dejar seguimiento y cerrar' }).click()
  await expect(page.getByText('Consulta cerrada')).toBeVisible()
  await expect(page.getByText('Ver cómo quedó el labio').first()).toBeVisible()

  await openNav(page, 'Pendientes')
  const item = page.getByRole('listitem').filter({ hasText: 'Control: Ver cómo quedó el labio' })
  await expect(item).toContainText('María Fernández')
  await item.getByRole('button', { name: 'Agendar a María Fernández' }).click()
  await sheet(page).getByRole('group', { name: 'Horarios libres' }).getByRole('button').last().click()
  await sheet(page).getByRole('button', { name: /^Agendar/ }).click()
  const anyway = sheet(page).getByRole('button', { name: 'Agendar igual' })
  await expect(page.getByText('Turno guardado').or(anyway)).toBeVisible()
  if (await anyway.isVisible()) await anyway.click()
  await expect(page.getByText('Turno guardado')).toBeVisible()
  await openNav(page, 'Pendientes')
  await expect(page.getByText('Consultas sin cerrar')).toBeHidden()
  await expect(page.getByText('Ver cómo quedó el labio')).toBeHidden()
  await page.getByRole('button', { name: 'Con turno', exact: true }).click()
  await expect(page.getByText('Ver cómo quedó el labio')).toBeVisible()
})

test('nada se sale del ancho de la pantalla', async ({ page }) => {
  await enter(page)
  for (const path of ['agenda', 'agenda/disponibilidad', 'agenda/semana?vista=lista', 'agenda/completar?fecha=2027-01-11', 'pacientes', 'pacientes/pat_001', 'pendientes', 'mas']) {
    await page.goto(`/o/corvera/${path}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('main').getByRole('status', { name: /Cargando|Abriendo/ })).toHaveCount(0)
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(extra, path).toBeLessThanOrEqual(0)
  }
  expect(isPhone(page)).toBe((page.viewportSize()?.width ?? 0) < 700)
})
