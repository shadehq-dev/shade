import { expectAccessible } from '../a11y.ts'
import { setUpEmail, tearDownEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Exporting the instance from the Settings screen (decision 0003 point 11). The test admin has no second factor, so signing in
 * again and the file are given in the browser: the card, the dialog's warning that the file is not encrypted and holds
 * personal data, a wrong code, and the form post that saves the `.tar`. What the server itself refuses is checked
 * against the instance at the end; the file, its manifest and its audit entry are tested in
 * `shade/test/features/instance-export/server/export.test.ts`.
 */

// Email is set up only by the tests that need it; back to not set up after each, failed or not (email.spec.ts expects it).
test.afterEach(async ({ page }) => {
  await tearDownEmail(page.request)
})

test('an admin exports the instance after signing in again, warned that the file is not encrypted', async ({ page }) => {
  const posted: Record<string, unknown>[] = []
  await page.route('**/api/instance/export/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: true } }))
  await page.route('**/api/instance/export/confirm', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    if (body.code !== '123456') return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION', message: 'Sign in again: the password or the second factor is not right', key: 'common.errors.signInAgain' } } })
    return route.fulfill({ json: { ticket: 'the-ticket', expiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  let form = ''
  await page.route('**/api/instance/export', async (route) => {
    form = route.request().postData() ?? ''
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/x-tar', 'content-disposition': 'attachment; filename="localhost-export-2026-11-11.tar"' }, body: Buffer.alloc(1024) })
  })

  await page.goto('/settings')
  const card = page.getByTestId('instance-export')
  await expect(card).toContainText('Export the instance')
  await expect(card).toContainText('It is not a backup')
  await expectAccessible(page)

  await page.getByTestId('instance-export-start').click()
  const dialog = page.getByTestId('instance-export-modal')
  await expect(page.getByTestId('instance-export-personal-data')).toContainText('not encrypted and holds personal data')
  await expect(dialog).toContainText('emailed to every admin')
  await expectAccessible(page)
  const confirm = page.getByTestId('instance-export-confirm')
  await expect(confirm).toBeDisabled()

  // A wrong code is said, and nothing is saved.
  await page.getByTestId('instance-export-password').fill('the password')
  await page.getByTestId('instance-export-code').fill('000000')
  await confirm.click()
  await expect(page.getByText('Could not export the instance').first()).toBeVisible()
  expect(form).toBe('')

  await page.getByTestId('instance-export-password').fill('the password')
  await page.getByTestId('instance-export-code').fill('123456')
  const saved = page.waitForEvent('download')
  await confirm.click()
  expect((await saved).suggestedFilename()).toBe('localhost-export-2026-11-11.tar')
  expect(form).toBe('ticket=the-ticket')
  expect(posted.at(-1)).toEqual({ password: 'the password', code: '123456' })
  await expect(page.getByText('The export has started').first()).toBeVisible()
})

test('the server asks admins to sign in again, and refuses anyone else', async ({ page, browser }) => {
  // Email is set up, which an export needs first; the test admin has no second factor: signing in again is refused before the password is tried.
  await setUpEmail(page.request)
  expect((await page.request.post('/api/instance/export/confirm', { data: { password: 'wrong', code: '123456' } })).status()).toBe(403)
  expect((await page.request.post('/api/instance/export', { form: { ticket: 'made-up' } })).status()).toBe(403)

  const stamp = Date.now()
  const email = `ed-instance-export-${stamp}@voorbeeld.test`
  const password = `instance-export-password-${stamp}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Ed Export', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.97' } })
  const ed = await context.newPage()
  await ed.goto('/login')
  await ed.getByLabel('Email').fill(email)
  await ed.getByLabel('Password').fill(password)
  await ed.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(ed).not.toHaveURL(/\/login/)
  expect((await ed.request.get('/api/instance/export/factors')).status()).toBe(403)
  expect((await ed.request.post('/api/instance/export', { form: { ticket: 'made-up' } })).status()).toBe(403)
  await expect(ed.getByTestId('instance-export')).toHaveCount(0)
  await context.close()
})
