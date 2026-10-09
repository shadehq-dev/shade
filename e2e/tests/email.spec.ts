import { expect, test } from '@playwright/test'

test('sets up email, and a failed test shows in the log', async ({ page }) => {
  await page.goto('/email')
  await expect(page.getByText('Not set up', { exact: true })).toBeVisible()

  await page.getByLabel('Sender name').fill('Voorbeeld')
  await page.getByLabel('Sender address').fill('info@voorbeeld.test')
  await page.getByLabel('Server').fill('smtp.mail.invalid')
  await page.getByLabel('Username').fill('info@voorbeeld.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  // The password is never shown again.
  await expect(page.getByLabel('Password')).toHaveValue('')

  // No such server: the test fails and the log says so.
  await page.getByLabel('Send a test to').fill('admin@voorbeeld.test')
  await page.getByRole('button', { name: 'Send test' }).click()
  await expect(page.getByText('The test email could not be sent').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('row', { name: /SHADE test email/ })).toContainText('Failed')
})
