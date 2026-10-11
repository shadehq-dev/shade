import { expect, test } from '@playwright/test'
import { setUpContactForm } from '../helpers'

test('switches visitor accounts on and deletes an account', async ({ page }) => {
  // Visitors confirm their address by email: email first.
  await setUpContactForm(page.request)
  await page.goto('/visitors')
  const accounts = page.getByRole('switch', { name: 'Visitor accounts on' })
  if (!await accounts.isChecked()) {
    await accounts.click()
    await expect(page.getByText('Visitor accounts are on').first()).toBeVisible()
  }

  // Someone signs up on the site (the visitor auth endpoint the account page uses).
  const email = `visitor-${Date.now()}@voorbeeld.test`
  const signedUp = await page.request.post('/api/visitor/auth/sign-up/email', {
    headers: { origin: 'http://localhost:4321' },
    data: { name: 'Vera Visitor', email, password: 'een-lang-wachtwoord' }
  })
  expect(signedUp.ok()).toBe(true)

  await page.reload()
  await page.getByPlaceholder('Search name or email…').fill(email)
  const row = page.getByRole('row', { name: new RegExp(email) })
  await expect(row).toContainText('Not confirmed')
  await row.getByRole('button', { name: 'Delete the account of Vera Visitor' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByText('Account deleted').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})
