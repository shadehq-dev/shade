import { expect, test } from '@playwright/test'

test('edits, resets and saves the theme', async ({ page }) => {
  await page.goto('/theme')
  await expect(page.getByRole('heading', { name: 'Theme' }).first()).toBeVisible()
  const width = page.getByLabel('Container width')
  await width.fill('1100')
  await width.press('Tab')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Theme saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/theme')).json()).containerWidth).toBe(1100)

  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get('/api/theme')).json()).containerWidth).not.toBe(1100)
})

test('keeps editors off the Theme screen', async ({ browser, request }) => {
  const email = `theme-editor-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await request.post('/api/users', { data: { email, name: 'Theme Editor', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await page.goto('/theme')
  await expect(page.getByText('You do not have access to this page.')).toBeVisible()
  // Editors get "View on site": the public settings are theirs to read (decision 15).
  expect((await page.request.get('/api/settings/public')).ok()).toBe(true)
  expect((await page.request.get('/api/settings')).status()).toBe(403)
  await context.close()
})

test('saves the site name, and shows the deploy webhook only masked', async ({ page }) => {
  expect((await page.request.patch('/api/settings', { data: { deployWebhookUrl: 'https://coolify.example.test/api/v1/deploy?token=geheim' } })).ok()).toBe(true)
  const settings = await (await page.request.get('/api/settings')).json() as { deployWebhookUrl: string }
  expect(settings.deployWebhookUrl).toBe('https://coolify.example.test/••••••••')

  await page.goto('/settings')
  await expect(page.getByRole('textbox', { name: 'Deploy webhook URL' })).toHaveValue('https://coolify.example.test/••••••••')
  const name = `Voorbeeld ${Date.now()}`
  await page.getByLabel('Site name').first().fill(name)
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/settings/public')).json()).siteName).toBe(name)
  // Saving the form did not touch the webhook.
  expect((await (await page.request.get('/api/settings')).json()).deployWebhookUrl).toBe('https://coolify.example.test/••••••••')
  expect((await page.request.patch('/api/settings', { data: { deployWebhookUrl: null } })).ok()).toBe(true)
})

test('sets the site time zone that calendars and analytics use', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Time zone' }).click()
  await page.getByPlaceholder(/Search/).fill('London')
  await page.getByRole('option', { name: 'Europe/London' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/settings')).json()).timeZone).toBe('Europe/London')

  // Not a time zone: refused. Then back to the default for the other tests.
  expect((await page.request.patch('/api/settings', { data: { timeZone: 'Mars/Olympus' } })).status()).toBe(422)
  expect((await page.request.patch('/api/settings', { data: { timeZone: 'Europe/Amsterdam' } })).ok()).toBe(true)
})

test('adds a self-hosted web font to the theme', async ({ page }) => {
  await page.goto('/theme')
  const fonts = page.getByTestId('web-fonts')
  await fonts.getByRole('button', { name: 'Add a web font' }).click()
  const library = page.getByRole('dialog', { name: 'Choose file' })
  await library.locator('input[type="file"]').setInputFiles('fixtures/test-font.woff2')
  await library.getByRole('button', { name: 'test-font.woff2' }).first().click()
  await library.getByRole('button', { name: 'Use file' }).click()

  // The family comes from the file name; the editor names it and uses it in a font stack.
  await expect(fonts.getByLabel('Family')).toHaveValue('test-font')
  await fonts.getByLabel('Family').fill('Voorbeeld Sans')
  await page.getByLabel('Body', { exact: true }).fill('"Voorbeeld Sans", system-ui, sans-serif')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Theme saved').first()).toBeVisible()
  const theme = await (await page.request.get('/api/theme')).json() as { webFonts: { family: string, mediaId: string }[] }
  expect(theme.webFonts).toEqual([expect.objectContaining({ family: 'Voorbeeld Sans', weight: 'variable', style: 'normal' })])
  const mediaId = theme.webFonts[0]!.mediaId
  const media = await (await page.request.get(`/api/media/${mediaId}`)).json() as { mime: string, url: string }
  expect(media.mime).toBe('font/woff2')
  // Served to the site's /preview, another origin: fonts need CORS.
  const file = await page.request.get(media.url)
  expect(file.ok()).toBe(true)
  expect(file.headers()['access-control-allow-origin']).toBe('*')

  // In use by the theme: the library will not delete it. Removed from the theme, it can go.
  expect((await page.request.delete(`/api/media/${mediaId}`)).status()).toBe(409)
  await fonts.getByRole('button', { name: 'Remove Voorbeeld Sans' }).click()
  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => ((await (await page.request.get('/api/theme')).json()) as { webFonts: unknown[] }).webFonts).toEqual([])
  expect((await page.request.delete(`/api/media/${mediaId}`)).ok()).toBe(true)
})
