import { expect, test } from '../test.ts'

test('sets up payments with a Mollie test key', async ({ page }) => {
  await page.goto('/payments')
  // A made-up test key: nothing calls Mollie here.
  const key = `test_${'x'.repeat(30)}`

  await page.getByLabel('API key').fill('sk_not_a_mollie_key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Could not save the payment settings').first()).toBeVisible()

  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('payments-mode')).toHaveText('Test mode')
  // The key is never shown again.
  await expect(page.getByLabel('API key')).toHaveValue('')
  await expect(page.getByText('A key is saved.')).toBeVisible()
  const settings = await (await page.request.get('/api/payments/settings')).json() as Record<string, unknown>
  expect(JSON.stringify(settings)).not.toContain(key)
  await expect(page.getByRole('link', { name: 'Payments' }).first()).toBeVisible()
})

test('filters payments, and removes the key', async ({ page }) => {
  await page.goto('/payments')
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Paid' }).click()
  await expect(page.getByText('No payments yet.')).toBeVisible()
  await page.getByRole('textbox', { name: 'Plugin' }).fill('dev-probe')

  // Removing asks first; afterwards payments are off until a key is entered again.
  await page.getByRole('button', { name: 'Remove key' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByText('The API key is removed').first()).toBeVisible()
  await expect(page.getByTestId('payments-mode')).toHaveText('Not set up')
  expect((await (await page.request.get('/api/payments/settings')).json()).secrets).toEqual({ mollieApiKey: false })
})

test('says the settings could not be loaded instead of "not set up", and loads them again (codebase review F6)', async ({ page }) => {
  let fail = true
  await page.route('**/api/payments/settings', route => (fail ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/payments')
  const alert = page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })
  await expect(alert).toBeVisible()
  // Nothing claims payments are not set up, and no key can be typed over what may be stored.
  await expect(page.getByTestId('payments-mode')).toHaveCount(0)
  await expect(page.getByLabel('API key')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)

  fail = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toHaveCount(0)
  await expect(page.getByLabel('API key')).toBeVisible()
  await expect(page.getByTestId('payments-mode')).toBeVisible()
})
