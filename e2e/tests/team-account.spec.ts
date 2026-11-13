import { expect, test } from '../test.ts'
import { setUpEmail } from '../helpers.ts'

/** Own name and email (decision 17), on a user of its own so the shared admin keeps its name and address. */
test('changes your own name, and your email once the new address confirms it', async ({ browser, request }) => {
  await setUpEmail(request)
  const stamp = Date.now()
  const email = `self-${stamp}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await request.post('/api/team', { data: { email, name: 'Self Editor', role: 'editor', password } })).ok()).toBe(true)

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)

  await page.goto('/account')
  await page.getByLabel('Name', { exact: true }).fill('Self Renamed')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText('Name saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/auth/me')).json()).name).toBe('Self Renamed')
  // The user menu shows the new name without a reload.
  await expect(page.getByRole('button', { name: 'Self Renamed' })).toBeVisible()

  // A wrong password is refused next to the field; the right one sends the link.
  await page.getByLabel('New email address').fill(`self-new-${stamp}@shade.test`)
  const emailCard = page.locator('form').filter({ has: page.getByLabel('New email address') })
  await emailCard.getByLabel('Current password').fill('not-my-password')
  await page.getByRole('button', { name: 'Send confirmation link' }).click()
  await expect(page.getByText('Current password is incorrect')).toBeVisible()
  await emailCard.getByLabel('Current password').fill(password)
  await page.getByRole('button', { name: 'Send confirmation link' }).click()
  await expect(page.getByText(`Link sent to self-new-${stamp}@shade.test`).first()).toBeVisible()
  // Nothing changes until the new address confirms.
  expect((await (await page.request.get('/api/auth/me')).json()).email).toBe(email)

  // The password card says so next to the field too.
  const passwordCard = page.locator('form').filter({ has: page.getByLabel('New password') })
  await passwordCard.getByLabel('Current password').fill('not-my-password')
  await passwordCard.getByLabel('New password').fill(`pw-${crypto.randomUUID()}`)
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(passwordCard.getByText('Current password is incorrect')).toBeVisible()
  await context.close()
})

test('says so when an email confirmation link is invalid', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/confirm-email?token=this-is-not-a-real-token-at-all')
  await expect(page.getByText('This link is invalid or has expired.')).toBeVisible()
  await context.close()
})
