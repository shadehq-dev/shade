import { expect, test } from '@playwright/test'

/*
 * Uploaded plugins (decision 0034): allowed by an admin, checked, consented to, installed switched off, set up and
 * switched on; then it answers visitors from the sandbox (workerd), keeping its own data; finally removed.
 */
test('uploads a plugin, consents, runs it in the sandbox and removes it', async ({ page }) => {
  // Start clean, whatever an earlier run left.
  await page.request.post('/api/plugin-catalog/greeter/turn-off', { data: { confirm: 'greeter' } })
  await page.request.post('/api/plugin-catalog/uploads/greeter/remove', { data: { confirmName: 'greeter' } })
  await page.request.put('/api/plugin-catalog/uploads/settings', { data: { allowUploads: false } })

  await page.goto('/plugins')
  const uploads = page.getByTestId('plugin-uploads')
  await expect(uploads.getByRole('button', { name: 'Upload a plugin' })).toHaveCount(0)
  await uploads.getByRole('switch', { name: 'Allow uploaded plugins' }).click()
  await expect(uploads.getByText('Only upload plugins you trust')).toBeVisible()

  // The file is checked, then the consent shows what it asks for.
  await uploads.getByTestId('plugin-upload-input').setInputFiles('fixtures/greeter.shade-plugin.json')
  const consent = page.getByRole('dialog', { name: 'Install greeter?' })
  await expect(consent.getByText('Nobody has checked this plugin\'s code.')).toBeVisible()
  await expect(consent.getByText('Keep its own data')).toBeVisible()
  await expect(consent.getByText('Answer visitors of the website (1 addresses)')).toBeVisible()
  await expect(consent.getByRole('button', { name: 'Install' })).toBeDisabled()
  await consent.getByTestId('plugin-consent-name').fill('greeter')
  await consent.getByRole('button', { name: 'Install' }).click()

  // Installed, switched off, and it needs its greeting first.
  const card = page.getByTestId('plugin-greeter')
  await expect(card.getByText('Uploaded', { exact: true })).toBeVisible()
  await expect(card.getByText('Needs setup')).toBeVisible()
  expect((await page.request.get('/api/visitor/greeter/greet')).status()).toBe(404)

  await card.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog')
  await settings.getByLabel('Greeting').fill('Hoi')
  await settings.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByText('Needs setup')).toHaveCount(0)
  await card.getByRole('switch', { name: 'greeter on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()

  // A visitor's request runs in the sandbox; the plugin keeps its own count.
  const first = await (await page.request.get('/api/visitor/greeter/greet?name=Ann')).json()
  const second = await page.request.get('/api/visitor/greeter/greet?name=Bob')
  expect(first).toEqual({ message: 'Hoi, Ann', count: 1 })
  expect(await second.json()).toEqual({ message: 'Hoi, Bob', count: 2 })
  // Data only, under the API's policy that loads and runs nothing.
  expect(second.headers()['content-type']).toMatch(/^application\/json/)
  expect(second.headers()['content-security-policy']).toContain('default-src \'none\'')

  // Off, then removed with everything it stored.
  await card.getByRole('switch', { name: 'greeter on' }).click()
  const off = page.getByRole('dialog', { name: 'Switch greeter off?' })
  await off.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByRole('switch', { name: 'greeter on' })).not.toBeChecked()
  expect((await page.request.get('/api/visitor/greeter/greet')).status()).toBe(404)

  await card.getByRole('button', { name: 'Remove' }).click()
  const remove = page.getByRole('dialog', { name: 'Remove greeter?' })
  await remove.getByLabel('Type greeter to confirm').fill('greeter')
  await remove.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByTestId('plugin-greeter')).toHaveCount(0)

  await page.request.put('/api/plugin-catalog/uploads/settings', { data: { allowUploads: false } })
})
