import { expect, test } from '@playwright/test'

test('creates a read token, shows it once, and revokes it', async ({ page }) => {
  const name = `Site build ${Date.now()}`
  await page.goto('/tokens')
  await page.getByRole('button', { name: 'New token' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Name').fill(name)
  await modal.getByRole('button', { name: 'Create token' }).click()

  // The value is shown once, and it works on the read API.
  await expect(modal.getByRole('button', { name: 'Done' })).toBeVisible()
  const value = await modal.getByRole('textbox').inputValue()
  expect(value.length).toBeGreaterThan(20)
  const response = await page.request.get('/api/public/pages', { headers: { authorization: `Bearer ${value}` } })
  expect(response.status()).toBe(200)
  await modal.getByRole('button', { name: 'Done' }).click()

  const row = page.getByRole('row', { name: new RegExp(name) })
  await expect(row).toBeVisible()
  await expect(row.getByText(value)).toHaveCount(0)

  await row.getByRole('button', { name: `Revoke: ${name}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  // Rows are hidden from assistive tech while the dialog is open: wait for it to close first.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toHaveCount(0)
  expect((await page.request.get('/api/public/pages', { headers: { authorization: `Bearer ${value}` } })).status()).toBe(401)
})

test('marks the tokens of a deactivated user, and does not offer that user', async ({ page }) => {
  const stamp = Date.now()
  const user = await (await page.request.post('/api/users', { data: { email: `bouw-${stamp}@example.test`, name: `Bouw ${stamp}`, role: 'editor' } })).json() as { id: string }
  const name = `Bouwtoken ${stamp}`
  expect((await page.request.post('/api/tokens', { data: { name, scope: 'read', userId: user.id } })).ok()).toBe(true)
  expect((await page.request.patch(`/api/users/${user.id}`, { data: { active: false } })).ok()).toBe(true)

  await page.goto('/tokens')
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('User deactivated')
  await page.getByRole('button', { name: 'New token' }).click()
  await page.getByRole('dialog').getByRole('combobox', { name: 'Acts as' }).click()
  await expect(page.getByRole('option', { name: new RegExp(`Bouw ${stamp}`) })).toHaveCount(0)
})
