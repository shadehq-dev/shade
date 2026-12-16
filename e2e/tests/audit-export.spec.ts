import { createHash } from 'node:crypto'
import { expectAccessible } from '../a11y.ts'
import { createTeamMember, setUpEmail, signIn, tearDownEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Exporting the audit log from the audit screen (decision 0018 point 12). The test admin has no second factor, so signing in
 * again and the file are given in the browser: the dialog takes the screen's filters, warns that the file holds
 * personal data, checks the file's SHA-256 against the server's and shows it. What the server itself refuses is
 * checked against the instance at the end; the file and its audit entry are tested in
 * `apps/api/test/http/controllers/team.audit-export.test.ts` and `shade/test/modules/team/team/server/audit-export.test.ts`.
 */

const FILE = Buffer.from('\uFEFFid,createdAt,actorId,actorName,actorModule,via,action,targetType,targetId,summary,meta\r\n')
const SHA256 = createHash('sha256').update(FILE).digest('hex')

// Email is set up only by the tests that need it; back to not set up after each, failed or not (email.spec.ts expects it).
test.afterEach(async ({ page }) => {
  await tearDownEmail(page.request)
})

test('an admin exports the audit log with the screen\'s filters after signing in again, and sees the file\'s hash', async ({ page }) => {
  const posted: Record<string, unknown>[] = []
  let form = ''
  await page.route('**/api/instance/data/audit/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: true, perDay: 10, earliest: '2026-01-01' } }))
  await page.route('**/api/instance/data/audit/confirm', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    if (body.code !== '123456') return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION', message: 'Sign in again: the password or the second factor is not right', key: 'common.errors.signInAgain' } } })
    return route.fulfill({ json: { ticket: 'the-ticket', expiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  // A form post the browser saves as it streams; the count and hash come from the result route meanwhile.
  await page.route('**/api/instance/data/audit', async (route) => {
    form = route.request().postData() ?? ''
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="audit-log-2026-10-01-to-2026-10-31.csv"' }, body: FILE })
  })
  await page.route('**/api/instance/data/audit/result', route => route.fulfill({ json: { filename: 'audit-log-2026-10-01-to-2026-10-31.csv', entries: 0, bytes: FILE.length, sha256: SHA256 } }))

  await page.goto('/audit')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('From', { exact: true }).fill('2026-10-01')
  await page.getByLabel('Up to and including').fill('2026-10-31')
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByTestId('audit-export-open').click()
  const dialog = page.getByTestId('take-data')
  await expect(page.getByTestId('audit-export-from')).toHaveValue('2026-10-01')
  await expect(page.getByTestId('audit-export-to')).toHaveValue('2026-10-31')
  await expect(page.getByTestId('audit-export-personal-data')).toContainText('This file holds personal data')
  await expect(dialog).toContainText('emailed to every admin')
  await expectAccessible(page)
  const confirm = page.getByTestId('take-data-confirm')
  await expect(confirm).toBeDisabled()

  // More than 366 days is refused before anything is asked.
  await page.getByTestId('audit-export-from').fill('2025-01-01')
  await expect(dialog).toContainText('at most 366 days')
  await page.getByTestId('audit-export-from').fill('2026-10-01')

  // A wrong code is said, and nothing is saved.
  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('000000')
  await confirm.click()
  await expect(page.getByText('Could not export the audit log').first()).toBeVisible()
  expect(form).toBe('')

  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('123456')
  const saved = page.waitForEvent('download')
  await confirm.click()
  expect((await saved).suggestedFilename()).toBe('audit-log-2026-10-01-to-2026-10-31.csv')
  expect(posted.at(-1)).toEqual({ password: 'the password', code: '123456', options: { format: 'csv', query: { from: '2026-10-01', to: '2026-10-31' } } })
  expect(form).toBe('ticket=the-ticket')
  await expect(page.getByTestId('audit-export-sha256')).toHaveText(SHA256)
  await expect(page.getByTestId('audit-export-done')).toContainText('sha256sum')
  await expectAccessible(page)
})

test('the server asks admins to sign in again, and refuses anyone else', async ({ page, browser }) => {
  // Email is set up, which an export needs first; the test admin has no second factor: signing in again is refused before the password is tried.
  await setUpEmail(page.request)
  const confirm = await page.request.post('/api/instance/data/audit/confirm', { data: { password: 'wrong', code: '123456', options: { format: 'csv', query: { from: '2026-11-01', to: '2026-11-01' } } } })
  expect(confirm.status()).toBe(403)
  expect((await page.request.post('/api/instance/data/audit', { form: { ticket: 'made-up' } })).status()).toBe(403)

  const stamp = Date.now()
  const email = `ed-export-${stamp}@voorbeeld.test`
  const password = `export-test-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Export', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.96' } })
  const ed = await context.newPage()
  await signIn(ed, email, password)
  expect((await ed.request.get('/api/instance/data/audit/factors')).status()).toBe(403)
  expect((await ed.request.post('/api/instance/data/audit', { form: { ticket: 'made-up' } })).status()).toBe(403)
  await context.close()
})
