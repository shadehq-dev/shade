import { expect, test } from '../test.ts'
import { createTeamMember, setUpEmail } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

/** These pages are for people who can't sign in: a browser without the admin session. */
const SIGNED_OUT = { cookies: [], origins: [] }

test('a signed-out editor asks for a reset link; a bad link is refused', async ({ browser }) => {
  const context = await browser.newContext({ storageState: SIGNED_OUT, locale: 'en-GB' })
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await page.getByLabel('Email').fill('nobody@shade.test')
  await page.getByRole('button', { name: 'Send the link' }).click()
  // The same answer whether the account exists or not.
  await expect(page.getByRole('status')).toContainText('If an account has this address')
  // Both pages meet WCAG 2.1 AA (decision 0015 point 44), with their answers showing.
  await expectAccessible(page)

  await page.goto('/reset-password?token=not-a-real-token-but-long-enough')
  await page.getByLabel('New password').fill('een-nieuw-wachtwoord')
  await page.getByLabel('Repeat the password').fill('een-nieuw-wachtwoord')
  await page.getByRole('button', { name: 'Save the password' }).click()
  await expect(page.getByText('This link is invalid or has expired')).toBeVisible()
  await expectAccessible(page)
  await context.close()
})

test('an admin sends an invitation from the Team screen, and is told when it did not go out', async ({ page }) => {
  await setUpEmail(page.request)
  const email = `invited-${Date.now()}@shade.test`
  await createTeamMember(page.request, { email, name: 'Invited Editor', role: 'editor' })
  await page.goto('/team?role=editor')
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Send invitation' }).click()
  // The test's mail server is never reached: the screen says so, never that it was sent (review F2).
  await expect(page.getByText('The invitation could not be sent: try again in a moment').first()).toBeVisible()
  await expect(page.getByText(`Invitation sent to ${email}`)).toHaveCount(0)
})
