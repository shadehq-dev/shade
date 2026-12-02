import { expect, test } from '../test.ts'

test('sets up email, and a failed test shows in the log', async ({ page }) => {
  await page.goto('/email')
  // Other specs on the same worker (email-bounces, email-messages) may have set email up already, so this saves its own
  // settings whatever the screen showed first.
  await expect(page.getByLabel('Sender name')).toBeVisible()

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
  const row = page.getByRole('row', { name: /SHADE test email admin@voorbeeld.test/ })
  await expect(row).toContainText('Failed')
  // What went wrong is shown as text, and the source is named.
  await expect(row).toContainText('Test email')
  await expect(row.getByTestId('email-error')).not.toBeEmpty()

  // The log filters by status.
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Sent' }).click()
  await expect(page.getByRole('row', { name: /SHADE test email admin@voorbeeld.test/ })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Failed' }).click()
  await expect(page.getByRole('row', { name: /SHADE test email admin@voorbeeld.test/ })).toBeVisible()
})

test('says the settings could not be loaded instead of "not set up", and loads them again (codebase review F9)', async ({ page }) => {
  let fail = true
  await page.route('**/api/email/settings', route => (fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/email')
  const alert = page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })
  await expect(alert).toBeVisible()
  // Nothing claims email is not set up, and no blank form can be saved over what may be stored.
  await expect(page.getByText('Not set up', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Sender name')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)

  fail = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toHaveCount(0)
  await expect(page.getByLabel('Sender name')).toBeVisible()
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
})

test('a sender address that is only a domain says why under its field', async ({ page }) => {
  await page.goto('/email')
  await page.getByLabel('Sender name').fill('Voorbeeld')
  await page.getByLabel('Sender address').fill('voorbeeld.test')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Enter a valid email address, such as name@example.org')).toBeVisible()
  // Not left on the field once it is corrected and saved.
  await page.getByLabel('Sender address').fill('info@voorbeeld.test')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Enter a valid email address, such as name@example.org')).toHaveCount(0)
})
