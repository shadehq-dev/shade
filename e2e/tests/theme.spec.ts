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
