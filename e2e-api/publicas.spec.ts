import { devices, expect, test } from '@playwright/test'

const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 15']

test('inicio, privacidad y términos se leen sin ingresar y sin JavaScript', async ({ browser, page }) => {
  await page.goto('/')
  for (const [link, file, title] of [
    ['Qué es Corvera', 'acerca', 'Corvera'], ['Privacidad', 'privacidad', 'Política de privacidad'], ['Términos', 'terminos', 'Términos de uso'],
  ] as const) {
    await expect(page.getByRole('link', { name: link })).toHaveAttribute('href', `/${file}.html`)
    const reader = await (await browser.newContext({ ...iphone, javaScriptEnabled: false })).newPage()
    await reader.goto(`/${file}.html`)
    await expect(reader.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    await expect(reader.getByRole('link', { name: 'Política de privacidad' }).first()).toHaveAttribute('href', 'privacidad.html')
    await reader.screenshot({ path: `test-results/publica-${file}.png`, fullPage: true })
  }
})
