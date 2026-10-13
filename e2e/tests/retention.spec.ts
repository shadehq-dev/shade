import { expect, test } from '@playwright/test'

test('an admin sets how long data is kept, never below the minimum', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByText('Data retention', { exact: true })).toBeVisible()

  const emailLog = page.getByRole('spinbutton', { name: 'Email log' })
  await expect(emailLog).toHaveValue('90')
  await expect(page.getByText('Default 90 days, at least 7.').first()).toBeVisible()
  // Fixed periods are shown, not editable; plugin kinds are listed too.
  await expect(page.getByRole('spinbutton', { name: 'Analytics: recognising a visitor' })).toBeDisabled()
  await expect(page.getByRole('spinbutton', { name: 'Orders', exact: true })).toHaveValue('2557')
  await expect(page.getByRole('spinbutton', { name: 'Orders never paid' })).toHaveValue('90')

  await emailLog.fill('30')
  await page.getByRole('button', { name: 'Update retention' }).click()
  await expect(page.getByText('Retention saved').first()).toBeVisible()
  await page.reload()
  await expect(page.getByRole('spinbutton', { name: 'Email log' })).toHaveValue('30')

  // The server holds the line even when the browser does not.
  const refused = await page.request.put('/api/retention', { data: { days: { 'email-log': 3 } } })
  expect(refused.status()).toBe(422)

  // Back to the default for the other tests.
  expect((await page.request.put('/api/retention', { data: { days: { 'email-log': 90 } } })).ok()).toBe(true)
})

test('an admin checks what the next clean-up deletes, and cleans up now', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Check what goes' }).click()
  await expect(page.getByTestId('retention-due-email-log')).toBeVisible()
  await expect(page.getByTestId('retention-due-analytics')).toBeVisible()

  await page.getByRole('button', { name: 'Clean up now' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Clean up' }).click()
  await expect(page.getByText(/Nothing was deleted|Deleted \d+ records?/).first()).toBeVisible()
  await expect(page.getByTestId('retention-due-email-log')).toHaveText('Nothing to delete')
})
