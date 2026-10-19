import { expect, test } from '../test'
import { setUpEmail } from '../helpers'

test('switches visitor accounts on and deletes an account', async ({ page }) => {
  // Visitors confirm their address by email: email first.
  await setUpEmail(page.request)
  await page.goto('/visitors')
  const accounts = page.getByRole('switch', { name: 'Visitor accounts on' })
  if (!await accounts.isChecked()) {
    await accounts.click()
    await expect(page.getByText('Visitor accounts are on').first()).toBeVisible()
  }

  // Someone signs up on the site (the visitor auth endpoint the account page uses).
  const email = `visitor-${Date.now()}@voorbeeld.test`
  const signedUp = await page.request.post('/api/v1/visitor/auth/sign-up/email', {
    headers: { origin: 'http://localhost:4321' },
    data: { name: 'Vera Visitor', email, password: 'een-lang-wachtwoord' }
  })
  expect(signedUp.ok()).toBe(true)

  await page.reload()
  await page.getByPlaceholder('Search name or email…').fill(email)
  const row = page.getByRole('row', { name: new RegExp(email) })
  await expect(row).toContainText('Not confirmed')
  await expect(row).toContainText('Not signed in')

  // Helping: the email again, then a link to choose a password (never confirming by hand: decision 0069), and the
  // name corrected.
  const actions = row.getByRole('button', { name: 'Actions for Vera Visitor' })
  await actions.click()
  await page.getByRole('menuitem', { name: 'Send confirmation email again' }).click()
  await expect(page.getByText('Confirmation email sent again').first()).toBeVisible()
  await actions.click()
  await expect(page.getByRole('menuitem', { name: 'Confirm address by hand' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Send a link to choose a password' }).click()
  await expect(page.getByText('Link to choose a password sent').first()).toBeVisible()
  // The address is confirmed only once the visitor uses the link.
  await expect(row).toContainText('Not confirmed')
  const found = await (await page.request.get(`/api/visitors?search=${encodeURIComponent(email)}`)).json() as { items: { id: string }[] }
  expect((await page.request.patch(`/api/visitors/${found.items[0]!.id}`, { data: { emailVerified: true } })).status()).toBe(422)
  await actions.click()
  await page.getByRole('menuitem', { name: 'Change name' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Vera Bezoeker')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Name changed').first()).toBeVisible()

  const renamed = page.getByRole('row', { name: new RegExp(email) })
  await renamed.getByRole('button', { name: 'Actions for Vera Bezoeker' }).click()
  await page.getByRole('menuitem', { name: 'Delete the account of Vera Bezoeker' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByText('Account deleted').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})
