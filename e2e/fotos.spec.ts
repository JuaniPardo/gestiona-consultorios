import { enter, expect, failNextWrite, isPhone, sheet, test } from './demo'

/** Fotos y autorizaciones (F6): visita correcta, usos bloqueados y acceso por rol. */

const PHOTOS = '/o/corvera/pacientes/pat_001/fotos'

test('toma una foto desde el celular y queda en la visita elegida', async ({ page, context }) => {
  await enter(page)
  await page.goto('/o/corvera/pacientes/pat_001')
  await page.getByRole('link', { name: 'Ver las 12 fotos' }).click()
  await expect(page.getByText('No cargues fotos de pacientes reales')).toBeVisible()
  const visit = page.getByRole('region', { name: 'Visita: Toxina botulínica' })
  await visit.getByRole('button', { name: 'Tomar fotos' }).click()
  await expect(sheet(page).getByText('María Fernández')).toBeVisible()

  let phone = page
  if (isPhone(page)) {
    await sheet(page).getByRole('button', { name: 'Empezar' }).click()
  } else {
    await sheet(page).getByRole('button', { name: 'Vincular el celular' }).click()
    const opened = context.waitForEvent('page')
    await sheet(page).getByRole('link', { name: 'Abrir pantalla del celular' }).click()
    phone = await opened
  }
  await expect(phone.getByText('Esta visita no es de hoy', { exact: false })).toBeVisible()
  await phone.getByRole('button', { name: 'Sí, es María Fernández' }).click()
  await phone.getByLabel('Zona').selectOption('lips')
  await phone.getByLabel('Vista').selectOption('profile_left')
  await phone.getByRole('button', { name: 'Sacar foto' }).click()
  await phone.getByRole('button', { name: 'Repetir' }).click()
  await phone.getByRole('button', { name: 'Sacar foto' }).click()
  await phone.getByRole('button', { name: 'Guardar' }).click()
  await expect(phone.getByText('Guardada en la visita: Labios, perfil izquierdo')).toBeVisible()
  await expect(phone.getByText('5 fotos en esta visita.')).toBeVisible()

  if (!isPhone(page)) {
    await expect(sheet(page).getByText('Llegó 1 foto')).toBeVisible()
    await sheet(page).getByRole('button', { name: 'Listo' }).click()
  } else {
    await page.getByRole('link', { name: 'Terminar y ver las fotos' }).click()
  }
  await expect(visit.getByRole('link', { name: /Labios.*Perfil izquierdo/ })).toBeVisible()
})

test('si se corta al enviar, no deja repetir a ciegas y reintentar guarda una sola', async ({ page }) => {
  test.skip(!isPhone(page), 'La captura es del iPhone')
  await enter(page)
  await page.goto(PHOTOS)
  await page.getByRole('button', { name: 'Tomar fotos' }).first().click()
  await sheet(page).getByRole('button', { name: 'Empezar' }).click()
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await expect(page.getByRole('button', { name: 'Sacar foto' })).toBeVisible()
  const capture = page.url()
  await failNextWrite(page, 'Se guarda, pero se corta la conexión antes de avisar')
  // Confirmar también es un guardado: se corta ese, y el siguiente se ensaya abajo.
  await page.goto(capture)
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await expect(page.getByText('Se cortó la conexión. Probá de nuevo.')).toBeVisible()
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await page.getByRole('button', { name: 'Sacar foto' }).click()
  await page.evaluate(
    () => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('gestiona-consultorios-demo')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const tx = open.result.transaction('meta', 'readwrite')
        tx.objectStore('meta').put({ key: 'settings', value: { nextWrite: 'lost_response', unavailableSourceIds: [] } })
        tx.oncomplete = () => {
          open.result.close()
          resolve()
        }
      }
    }),
  )
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('No sabemos si llegó')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Repetir' })).toBeDisabled()
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByText('5 fotos en esta visita.')).toBeVisible()
})

test('al caducar la vinculación pide confirmar de nuevo y conserva la toma', async ({ page }) => {
  test.skip(!isPhone(page), 'La captura es del iPhone')
  await enter(page)
  await page.goto(PHOTOS)
  await page.getByRole('button', { name: 'Tomar fotos' }).first().click()
  await sheet(page).getByRole('button', { name: 'Empezar' }).click()
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await page.getByRole('button', { name: 'Sacar foto' }).click()
  await page.clock.fastForward('12:00')
  await expect(page.getByText('La vinculación caducó')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guardar' })).toBeHidden()
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('5 fotos en esta visita.')).toBeVisible()
})

test('compara dos fechas de la misma zona y vista', async ({ page }) => {
  await enter(page)
  await page.goto(`${PHOTOS}?ver=comparar`)
  await page.getByRole('group', { name: 'Zona' }).getByRole('button', { name: 'Labios' }).click()
  await expect(page.getByRole('img', { name: 'Labios, de frente' })).toHaveCount(2)
  const first = page.getByLabel('Primera fecha')
  const second = page.getByLabel('Segunda fecha')
  expect(await first.inputValue()).toBe('foto_1_4')
  expect(await second.inputValue()).toBe('foto_3_4')
  await first.selectOption('foto_2_4')
  await expect(page.getByText('Visita: Toxina botulínica')).toBeVisible()
})

test('prueba negativa: docencia habilitada, redes bloqueadas, y revocar corta la salida', async ({ page }) => {
  await enter(page)
  await page.goto(`${PHOTOS}/foto_3_4`)
  const use = (name: string) => page.getByRole('group', { name })
  await expect(use('Redes sociales').getByText('Rechazado')).toBeVisible()
  await expect(use('Redes sociales').getByRole('button')).toHaveCount(0)
  await expect(use('Mostrar a otra paciente').getByText('Sin registrar')).toBeVisible()
  await expect(use('Mostrar a otra paciente').getByRole('button')).toHaveCount(0)
  await use('Docencia o cursos').getByRole('button', { name: 'Preparar copia' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('link', { name: 'Descargar copia' }).click()
  expect((await download).suggestedFilename()).not.toMatch(/mar[ií]a|fern/i)
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click()

  await page.getByRole('link', { name: 'Ver autorizaciones' }).click()
  await page.getByRole('region', { name: 'Docencia o cursos' }).getByRole('button', { name: 'Cambiar decisión' }).click()
  await sheet(page).getByRole('button', { name: 'Guardar' }).click()
  await expect(sheet(page).getByText('Elegí qué decidió')).toBeVisible()
  await sheet(page).getByLabel('Retira la autorización que había dado').click()
  await sheet(page).getByLabel('Todas, también las próximas').click()
  await sheet(page).getByLabel('Respaldo').fill('Lo pidió por teléfono')
  await sheet(page).getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByRole('region', { name: 'Docencia o cursos' }).getByText('Revocado').first()).toBeVisible()
  await page.goto(`${PHOTOS}/foto_3_4`)
  await expect(use('Docencia o cursos').getByText('Revocado')).toBeVisible()
  await expect(use('Docencia o cursos').getByRole('button')).toHaveCount(0)
})

test('fotos en una consulta abierta: vuelve a lo escrito y no deja descartarla', async ({ page }) => {
  await enter(page)
  await page.goto('/o/corvera/pacientes/pat_001')
  await page.getByRole('button', { name: 'Registrar consulta' }).click()
  await page.getByLabel('Motivo').fill('Control de labios')
  await page.getByRole('link', { name: 'Agregar fotos' }).click()
  // Solo la visita abierta: con las demás a la vista, la foto podría ir a otra.
  await expect(page.getByRole('region', { name: 'Visita: Control de labios' })).toBeVisible()
  await expect(page.getByRole('region', { name: /^Visita:/ })).toHaveCount(1)
  await page.getByRole('button', { name: 'Tomar fotos' }).click()
  if (isPhone(page)) {
    await sheet(page).getByRole('button', { name: 'Empezar' }).click()
  } else {
    await sheet(page).getByRole('button', { name: 'Vincular el celular' }).click()
    const path = await sheet(page).getByRole('link', { name: 'Abrir pantalla del celular' }).getAttribute('href')
    await page.goto(path!)
  }
  await page.getByRole('button', { name: /^Sí, es/ }).click()
  await page.getByRole('button', { name: 'Sacar foto' }).click()
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('1 foto en esta visita.')).toBeVisible()
  await page.getByRole('link', { name: 'Terminar y ver las fotos' }).click()
  await page.getByRole('link', { name: 'Volver a la consulta' }).click()
  await expect(page.getByLabel('Motivo')).toHaveValue('Control de labios')
  await expect(page.getByRole('link', { name: 'Fotos de esta visita (1)' })).toBeVisible()
  await page.getByRole('button', { name: 'Descartar', exact: true }).click()
  await page.getByRole('button', { name: 'Descartar consulta' }).click()
  await expect(page.getByText(/ya tiene fotos guardadas/)).toBeVisible()
})

test('anular una foto pide el motivo, la saca de la galería y deja constancia', async ({ page }) => {
  await enter(page)
  await page.goto(`${PHOTOS}/foto_3_4`)
  await page.getByRole('button', { name: 'Anular esta foto' }).click()
  await sheet(page).getByRole('button', { name: 'Anular foto' }).click()
  await expect(sheet(page).getByText('Escribí el motivo')).toBeVisible()
  await sheet(page).getByLabel('Motivo').fill('Era de otra visita')
  await sheet(page).getByRole('button', { name: 'Anular foto' }).click()
  await expect(page.getByRole('heading', { name: 'Fotos anuladas' })).toBeVisible()
  await expect(page.getByText('Motivo: Era de otra visita')).toBeVisible()
  await page.goto(`${PHOTOS}/foto_3_4`)
  await expect(page.getByText('No encontramos esa foto')).toBeVisible()
})

test('una visita que no existe no muestra las demás en su lugar', async ({ page }) => {
  await enter(page)
  await page.goto(`${PHOTOS}?visita=otra`)
  await expect(page.getByText('No encontramos esa visita')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tomar fotos' })).toHaveCount(0)
})

for (const name of ['Sofía', 'Marta'] as const) {
  test(`${name} no ve fotos ni con el enlace directo`, async ({ page }) => {
    await enter(page, name)
    await page.goto('/o/corvera/pacientes/pat_001')
    await expect(page.getByRole('heading', { name: 'Datos administrativos' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Fotos' })).toBeHidden()
    for (const path of [PHOTOS, `${PHOTOS}/foto_3_4`, `${PHOTOS}?ver=autorizaciones`, '/o/corvera/captura/cualquiera']) {
      await page.goto(path)
      await expect(page.getByText('No tenés acceso a esta sección')).toBeVisible()
      await expect(page.getByRole('main').locator('img')).toHaveCount(0)
    }
  })
}
