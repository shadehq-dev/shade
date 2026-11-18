import { expectAccessible } from '../a11y.ts'
import { createTeamMember, setUpEmail, signIn, tearDownEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Taking a copy of the instance's data from the Settings screen (decision 0003 points 10 and 11), through the one dialog every
 * copy uses (`TakeDataModal`): a backup from the Backups card (kind `backup`), then the instance's export (kind
 * `instance`). The audit log's export (kind `audit`) is on the audit screen: `audit-export.spec.ts`.
 *
 * The backup. The test instance has no bucket (no SHADE_BACKUP_URL), so
 * the screens are driven with the bucket's answers given in the browser: the list, signing in again, and the form post
 * that saves the file. What the server itself refuses is checked against the instance at the end. The streaming and the
 * checks on the way are tested in `apps/api/test/http/controllers/take-data.test.ts`.
 */

const ID = 'backup-20261111T030000Z'
const OVERVIEW = {
  status: { enabled: true, lastBackup: { at: '2026-11-11T03:00:00.000Z', outcome: 'ok', backupId: ID, bytes: 3_145_728, error: null }, lastGoodBackupAt: '2026-11-11T03:00:00.000Z', lastRehearsal: null, lastGoodRehearsalAt: null },
  busy: false,
  rehearsalEnabled: false,
  settings: { cron: '0 3 * * *', keep: { daily: 7, weekly: 4, monthly: 6 } },
  defaults: { cron: '0 3 * * *', keep: { daily: 7, weekly: 4, monthly: 6 } },
  runs: []
}

// Email is set up only by the tests that need it; back to not set up after each, failed or not (email.spec.ts expects it).
test.afterEach(async ({ page }) => {
  await tearDownEmail(page.request)
})

test('an admin downloads a backup after signing in again, with the key never in the admin', async ({ page }) => {
  const posted: Record<string, unknown>[] = []
  await page.route('**/api/backups', route => route.request().method() === 'GET' ? route.fulfill({ json: OVERVIEW }) : route.fallback())
  await page.route('**/api/backups/downloads', route => route.fulfill({ json: [{ id: ID, createdAt: '2026-11-11T03:00:00.000Z', reason: 'schedule', bytes: 3_150_000 }] }))
  await page.route('**/api/instance/data/backup/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: true, perDay: 5 } }))
  await page.route('**/api/instance/data/backup/confirm', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    if (body.code !== '123456') return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION', message: 'Sign in again: the password or the second factor is not right', key: 'common.errors.signInAgain' } } })
    return route.fulfill({ json: { ticket: 'the-ticket', expiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  let form = ''
  await page.route('**/api/instance/data/backup', async (route) => {
    form = route.request().postData() ?? ''
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/x-tar', 'content-disposition': `attachment; filename="${ID}.tar"` }, body: Buffer.alloc(1024) })
  })

  await page.goto('/settings')
  const downloads = page.getByTestId('backups-downloads')
  await expect(downloads).toContainText('Download a backup')
  await expect(downloads).toContainText('Ask whoever runs your server')
  await expectAccessible(page)

  await downloads.getByRole('button', { name: /Download the backup of/ }).click()
  const dialog = page.getByTestId('take-data')
  await expect(dialog).toContainText(ID)
  await expect(page.getByTestId('backup-download-key-note')).toContainText('never in the admin')
  await expectAccessible(page)
  const confirm = page.getByTestId('take-data-confirm')
  await expect(confirm).toBeDisabled()

  // A wrong code is said, and nothing is saved.
  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('000000')
  await confirm.click()
  await expect(page.getByText('Could not download the backup').first()).toBeVisible()
  expect(form).toBe('')

  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('123456')
  const saved = page.waitForEvent('download')
  await confirm.click()
  expect((await saved).suggestedFilename()).toBe(`${ID}.tar`)
  expect(form).toBe('ticket=the-ticket')
  expect(posted.at(-1)).toEqual({ password: 'the password', code: '123456', options: { id: ID } })
  await expect(page.getByText('The download has started').first()).toBeVisible()
  // The key is in no answer and on no screen.
  await expect(page.locator('body')).not.toContainText('SHADE_BACKUP_KEY=')
})

test('without email set up, the dialog says so and offers no way to confirm', async ({ page }) => {
  await page.route('**/api/backups', route => route.request().method() === 'GET' ? route.fulfill({ json: OVERVIEW }) : route.fallback())
  await page.route('**/api/backups/downloads', route => route.fulfill({ json: [{ id: ID, createdAt: '2026-11-11T03:00:00.000Z', reason: 'schedule', bytes: 3_150_000 }] }))
  await page.route('**/api/instance/data/backup/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: false, perDay: 5 } }))

  await page.goto('/settings')
  await page.getByTestId('backups-downloads').getByRole('button', { name: /Download the backup of/ }).click()
  const notice = page.getByTestId('take-data-email-first')
  await expect(notice).toContainText('Set up email first: every admin is emailed about each copy')
  await expect(notice.getByRole('link', { name: 'Open Email' })).toHaveAttribute('href', '/email')
  await expect(page.getByTestId('take-data-confirm')).toHaveCount(0)
  await expect(page.getByTestId('take-data-password')).toHaveCount(0)
  await expectAccessible(page)
})

test('the server refuses downloads without a bucket, and to anyone but admins', async ({ page, browser }) => {
  await setUpEmail(page.request)
  expect((await page.request.get('/api/backups/downloads')).status()).toBe(404)
  expect((await page.request.post('/api/instance/data/backup', { form: { ticket: 'made-up' } })).status()).toBe(404)

  const stamp = Date.now()
  const email = `ed-download-${stamp}@voorbeeld.test`
  const password = `download-test-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Download', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.95' } })
  const ed = await context.newPage()
  await signIn(ed, email, password)
  expect((await ed.request.get('/api/backups/downloads')).status()).toBe(403)
  expect((await ed.request.get('/api/instance/data/backup/factors')).status()).toBe(403)
  await context.close()
})

/*
 * The instance's export. The test admin has no second factor, so signing in again and the file are given in the browser:
 * the card, the dialog's warning that the file is not encrypted and holds personal data, a wrong code, and the form post
 * that saves the `.tar`. The file, its manifest and its audit entry are tested in
 * `shade/test/features/instance-export/server/export.test.ts`.
 */

test('an admin exports the instance after signing in again, warned that the file is not encrypted', async ({ page }) => {
  const posted: Record<string, unknown>[] = []
  await page.route('**/api/instance/data/instance/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: true, perDay: 5 } }))
  await page.route('**/api/instance/data/instance/confirm', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    if (body.code !== '123456') return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION', message: 'Sign in again: the password or the second factor is not right', key: 'common.errors.signInAgain' } } })
    return route.fulfill({ json: { ticket: 'the-ticket', expiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  let form = ''
  await page.route('**/api/instance/data/instance', async (route) => {
    form = route.request().postData() ?? ''
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/x-tar', 'content-disposition': 'attachment; filename="localhost-export-2026-11-11.tar"' }, body: Buffer.alloc(1024) })
  })

  await page.goto('/settings')
  const card = page.getByTestId('instance-export')
  await expect(card).toContainText('Export the instance')
  await expect(card).toContainText('It is not a backup')
  await expectAccessible(page)

  await page.getByTestId('instance-export-start').click()
  const dialog = page.getByTestId('take-data')
  await expect(page.getByTestId('instance-export-personal-data')).toContainText('not encrypted and holds personal data')
  await expect(dialog).toContainText('emailed to every admin')
  await expectAccessible(page)
  const confirm = page.getByTestId('take-data-confirm')
  await expect(confirm).toBeDisabled()

  // A wrong code is said, and nothing is saved.
  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('000000')
  await confirm.click()
  await expect(page.getByText('Could not export the instance').first()).toBeVisible()
  expect(form).toBe('')

  await page.getByTestId('take-data-password').fill('the password')
  await page.getByTestId('take-data-code').fill('123456')
  const saved = page.waitForEvent('download')
  await confirm.click()
  expect((await saved).suggestedFilename()).toBe('localhost-export-2026-11-11.tar')
  expect(form).toBe('ticket=the-ticket')
  expect(posted.at(-1)).toEqual({ password: 'the password', code: '123456', options: {} })
  await expect(page.getByText('The export has started').first()).toBeVisible()
})

test('the server asks admins to sign in again before an export, and refuses anyone else', async ({ page, browser }) => {
  // Email is set up, which an export needs first; the test admin has no second factor: signing in again is refused before the password is tried.
  await setUpEmail(page.request)
  expect((await page.request.post('/api/instance/data/instance/confirm', { data: { password: 'wrong', code: '123456' } })).status()).toBe(403)
  expect((await page.request.post('/api/instance/data/instance', { form: { ticket: 'made-up' } })).status()).toBe(403)

  const stamp = Date.now()
  const email = `ed-instance-export-${stamp}@voorbeeld.test`
  const password = `instance-export-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Export', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.97' } })
  const ed = await context.newPage()
  await signIn(ed, email, password)
  expect((await ed.request.get('/api/instance/data/instance/factors')).status()).toBe(403)
  expect((await ed.request.post('/api/instance/data/instance', { form: { ticket: 'made-up' } })).status()).toBe(403)
  await expect(ed.getByTestId('instance-export')).toHaveCount(0)
  await context.close()
})
