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
  await desk.goto(day)
  await expect(desk.getByRole('button', { name: /^Libre/ }).first()).toBeVisible()
  await phone.goto(day)
  await phone.getByRole('button', { name: /^Libre/ }).last().click()
  await sheet(phone).getByLabel('¿Qué anotamos?').fill(name)
  await sheet(phone).getByLabel('Ya dejó la seña').check()
  await sheet(phone).getByLabel('Monto de la seña').fill('150')
  await sheet(phone).getByRole('button', { name: /^Agendar/ }).click()
  await expect(phone.getByText('Turno guardado')).toBeVisible()
  await expect(phone.getByRole('button', { name: new RegExp(name) })).toContainText(/Señado Bs\s?150/)

  // El mismo día en la otra pantalla, que ya estaba abierta con otra cuenta: aparece sin recargar.
  const card = desk.getByRole('button', { name: new RegExp(name) })
  await expect(card).toContainText(/Señado Bs\s?150/, { timeout: 15_000 })
  await card.click()
  await expect(sheet(desk).getByText(/Google|sincroniz/i)).toHaveCount(0)
  await sheet(desk).getByRole('button', { name: 'Cancelar turno' }).click()
  await sheet(desk).getByRole('alert').getByRole('button', { name: 'Cancelar turno' }).click()
  await expect(card).toHaveCount(0)

  // Y a la inversa, a pedido.
  await phone.getByRole('button', { name: 'Actualizar agenda' }).click()
  await expect(phone.getByRole('button', { name: new RegExp(name) })).toHaveCount(0)
})

/** La ficha de la paciente de ejemplo. Su identificador depende de la base. */
async function openStory(page: Page) {
  await nav(page).getByRole('link', { name: 'Pacientes' }).click()
  await page.getByLabel('Buscar pacientes').fill('5012 3456')
  await page.getByRole('link', { name: /María Fernández/ }).click()
}

test('la médica registra la consulta y fotografía desde el celular; recepción no ve nada de eso', async ({ browser }) => {
  const desk = await open(browser, macbook, 'patricia@corvera.test')
  await openStory(desk)
  // La ficha trae lo que se cargó de ejemplo. Ninguna pantalla habla de la demo.
  await expect(desk.getByText('Ácido hialurónico (ejemplo), 1 ml').first()).toBeVisible()
  await desk.getByRole('button', { name: 'Registrar consulta' }).click()
  const reason = `Consulta ${Date.now().toString().slice(-6)}`
  await desk.getByLabel('Motivo').fill(reason)
  await expect(desk.getByText(/^Borrador de .*, guardado/)).toBeVisible({ timeout: 15_000 })

  // El código se lee con el celular, que ingresa con la misma cuenta y vuelve a esa visita.
  await desk.getByRole('link', { name: 'Agregar fotos' }).click()
  await desk.getByRole('region', { name: new RegExp(reason) }).getByRole('button', { name: 'Tomar fotos' }).click()
  await sheet(desk).getByRole('button', { name: 'Vincular el celular' }).click()
  await expect(sheet(desk).getByRole('img', { name: 'Código para abrir la cámara en el celular' })).toBeVisible()
  const capture = await sheet(desk).getByRole('link', { name: 'Abrir en este equipo' }).getAttribute('href')
  const phone = await (await browser.newContext(iphone)).newPage()
  await phone.goto(capture!)
  await signIn(phone, 'patricia@corvera.test')
  await phone.getByRole('button', { name: 'Sí, es María Fernández' }).click()
  await expect(phone.getByText(/simulada|demo/i)).toHaveCount(0)
  await phone.getByLabel('Zona').selectOption('lips')
  await phone.locator('input[type=file][capture]').setInputFiles({ name: 'toma.jpg', mimeType: 'image/jpeg', buffer: await drawing(phone) })
  await expect(phone.getByRole('img', { name: 'Toma sin guardar: Labios, de frente' })).toBeVisible()
  await phone.getByRole('button', { name: 'Guardar' }).click()
  await expect(phone.getByText('Guardada en la visita: Labios, de frente')).toBeVisible()
  await expect(sheet(desk).getByText('Llegó 1 foto')).toBeVisible()

  // De la galería, sin fecha propia: no se guarda hasta ponerla.
  await phone.getByLabel('Zona').selectOption('neck')
  await phone.locator('input[type=file]:not([capture])').setInputFiles({ name: 'vieja.jpg', mimeType: 'image/jpeg', buffer: await drawing(phone) })
  await expect(phone.getByText('Esta foto no trae la fecha.')).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  await phone.getByLabel('¿Qué día se sacó?').fill('2026-10-05')
  await expect(phone.getByText('No es el día de la visita.')).toBeVisible()
  await phone.getByRole('button', { name: 'Guardar' }).click()
  await expect(phone.getByText('Guardada en la visita: Cuello, de frente')).toBeVisible()
  await expect(sheet(desk).getByText('Llegaron 2 fotos')).toBeVisible()
  await sheet(desk).getByRole('button', { name: 'Listo' }).click()

  await desk.goBack()
  await desk.getByRole('button', { name: 'Cerrar consulta' }).click()
  await sheet(desk).getByLabel('Atención a demanda').check()
  await sheet(desk).getByRole('button', { name: 'Cerrar a demanda' }).click()
  await expect(desk.getByText('Consulta cerrada')).toBeVisible()

  const gallery = `${new URL(desk.url()).pathname}/fotos`
  await desk.goto(gallery)
  await desk.getByRole('region', { name: new RegExp(reason) }).getByRole('link', { name: /Labios/ }).click()
  const original = desk.getByRole('img', { name: 'Labios, de frente' }).first()
  await expect(original).toBeVisible()
  expect(await original.evaluate((img: HTMLImageElement) => [img.complete, img.naturalWidth > 0])).toEqual([true, true])
  await desk.getByRole('group', { name: 'Docencia o cursos' }).getByRole('button', { name: 'Preparar copia' }).click()
  const download = desk.waitForEvent('download')
  await sheet(desk).getByRole('link', { name: 'Descargar copia' }).click()
  expect((await download).suggestedFilename()).toMatch(/^copia-\w+\.jpg$/)

  // Recepción: pendientes delegados, sin historia ni fotos, aunque tenga la dirección.
  const front = await open(browser, macbook, 'sofia@corvera.test')
  await openStory(front)
  await expect(front.getByRole('heading', { name: 'Datos administrativos' })).toBeVisible()
  await expect(front.getByText('Ácido hialurónico')).toHaveCount(0)
  await front.goto(gallery)
  await expect(front.getByRole('img')).toHaveCount(0)
  await nav(front).getByRole('link', { name: 'Pendientes' }).click()
  await expect(front.getByRole('heading', { name: 'Se cayó el turno' })).toBeVisible()
  await expect(front.getByRole('main')).not.toContainText(/toxina|labios|láser|armonización|bioestimulador/i)
})

/** Un color plano: las pruebas nunca usan la foto de una persona. */
const drawing = async (page: Page) =>
  Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 1200
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#c9a18b'
    ctx.fillRect(0, 0, 900, 1200)
    return canvas.toDataURL('image/jpeg').split(',')[1]!
  }), 'base64')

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

test('la médica pone la foto de perfil y recepción la ve, sin poder cambiarla', async ({ browser }) => {
  const phone = await open(browser, iphone, 'patricia@corvera.test')
  await openStory(phone)
  await phone.getByRole('button', { name: 'Foto de perfil' }).click()
  await sheet(phone).locator('input[type=file]').setInputFiles({ name: 'perfil.jpg', mimeType: 'image/jpeg', buffer: await drawing(phone) })
  await expect(sheet(phone).getByRole('button', { name: 'Cambiar foto' })).toBeVisible()

  const desk = await open(browser, macbook, 'sofia@corvera.test')
  const asked: string[] = []
  desk.on('request', (r) => r.url().includes('/patient-avatars') && asked.push(r.url()))
  await nav(desk).getByRole('link', { name: 'Pacientes' }).click()
  await desk.getByLabel('Buscar pacientes').fill('5012 3456')
  const photo = desk.getByRole('link', { name: /María Fernández/ }).locator('img')
  await expect(photo).toHaveJSProperty('naturalWidth', 160)
  // Ya la tiene: volver a buscar no la pide otra vez.
  const before = asked.length
  await desk.getByLabel('Buscar pacientes').fill('maria fer')
  await expect(photo).toBeVisible()
  expect(asked.length).toBe(before)

  await desk.getByRole('link', { name: /María Fernández/ }).click()
  await desk.getByRole('button', { name: 'Editar datos' }).click()
  await expect(sheet(desk).getByLabel('Nombre', { exact: true })).toBeVisible()
  await expect(desk.getByRole('button', { name: /foto/i })).toHaveCount(0)

  await sheet(phone).getByRole('button', { name: 'Quitar' }).click()
  await expect(sheet(phone).getByRole('button', { name: 'Agregar foto' })).toBeVisible()
})
