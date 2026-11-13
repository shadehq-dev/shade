import { expect, test } from '../test.ts'

// The site settings (decision 0005). The theme, the build hook and the Preview address are the website plugin's
// (decision 0013): its own browser tests have them.

test('saves the site name, and keeps editors to the public settings', async ({ page, browser, request }) => {
  await page.goto('/settings')
  const name = `Voorbeeld ${Date.now()}`
  await page.getByLabel('Site name').first().fill(name)
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/settings/public')).json()).siteName).toBe(name)
  // No build hook or Preview address here any more.
  await expect(page.getByRole('textbox', { name: 'Build hook URL' })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Preview address' })).toHaveCount(0)

  const email = `settings-editor-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await request.post('/api/team', { data: { email, name: 'Settings Editor', role: 'editor', password } })).ok()).toBe(true)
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

test('saves each card on its own, keeping what is typed in the others (UI review 5e)', async ({ page }) => {
  await page.goto('/settings')
  const name = `Kaart ${Date.now()}`
  const description = `Omschrijving ${Date.now()}`
  // Nothing typed: no card has anything to save.
  await expect(page.getByTestId('settings-save-site')).toBeDisabled()
  await expect(page.getByTestId('settings-save-seo')).toBeDisabled()

  await page.getByLabel('Site name').first().fill(name)
  await page.getByLabel('Description').first().fill(description)
  await page.getByTestId('settings-save-site').click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/settings')).json()).siteName).toBe(name)

  // The SEO card still holds its text, unsaved, and saves it now.
  await expect(page.getByLabel('Description').first()).toHaveValue(description)
  await expect(page.getByTestId('settings-save-site')).toBeDisabled()
  await expect(page.getByTestId('settings-save-seo')).toBeEnabled()
  // The button is disabled while it saves too: wait for the save itself before reading back.
  const saved = page.waitForResponse(answer => answer.url().endsWith('/api/settings') && answer.request().method() === 'PATCH')
  await page.getByTestId('settings-save-seo').click()
  expect((await saved).ok()).toBe(true)
  await expect(page.getByTestId('settings-save-seo')).toBeDisabled()
  expect((await (await page.request.get('/api/settings')).json()).defaultSeo.description).toBe(description)
})

test('refuses languages saved on a screen loaded before someone else saved them, and reloads them (the concurrency pass)', async ({ page }) => {
  const before = (await (await page.request.get('/api/settings')).json()).languages
  await page.goto('/settings')
  await expect(page.getByTestId('settings-save-languages')).toBeVisible()
  // Meanwhile another admin adds German.
  expect((await page.request.patch('/api/settings', { data: { languages: { ...before, others: [...before.others, { code: 'de', visible: false }] } } })).ok()).toBe(true)
  try {
    await page.getByRole('button', { name: 'Add language' }).click()
    await page.getByLabel('Language code').last().fill('fr')
    await page.getByTestId('settings-save-languages').click()
    // Nothing is saved: German stays, and the card says why and offers to reload.
    const changed = page.getByTestId('settings-changed-languages')
    await expect(changed).toContainText('Someone else changed this meanwhile')
    await expect(page.getByTestId('settings-save-languages')).toBeDisabled()
    expect((await (await page.request.get('/api/languages')).json()).others).toEqual([...before.others, { code: 'de', visible: false }])
    await changed.getByRole('button', { name: 'Reload' }).click()
    await expect(changed).toBeHidden()
    await expect(page.getByLabel('Language code').last()).toHaveValue('de')
  } finally {
    await page.request.patch('/api/settings', { data: { languages: before } })
  }
})
