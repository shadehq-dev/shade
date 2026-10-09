import { expect, test } from '@playwright/test'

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
