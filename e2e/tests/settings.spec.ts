import { expect, test } from '../test'

// The site settings (decision 0005). The theme, the deploy webhook and the Preview address are the website plugin's
// (decision 0013): its own browser tests have them.

test('saves the site name, and keeps editors to the public settings', async ({ page, browser, request }) => {
  await page.goto('/settings')
  const name = `Voorbeeld ${Date.now()}`
  await page.getByLabel('Site name').first().fill(name)
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/settings/public')).json()).siteName).toBe(name)
  // No deploy webhook or Preview address here any more.
  await expect(page.getByRole('textbox', { name: 'Deploy webhook URL' })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Preview address' })).toHaveCount(0)

  const email = `settings-editor-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await request.post('/api/users', { data: { email, name: 'Settings Editor', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const editor = await context.newPage()
  await editor.goto('/login')
  await editor.getByLabel('Email').fill(email)
  await editor.getByLabel('Password').fill(password)
  await editor.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(editor).not.toHaveURL(/\/login/)
  // Editors get "View on site": the public settings are theirs to read (decision 15).
  expect((await editor.request.get('/api/settings/public')).ok()).toBe(true)
  expect((await editor.request.get('/api/settings')).status()).toBe(403)
  await context.close()
})

test('sets the site time zone that calendars and plugins use', async ({ page }) => {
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
