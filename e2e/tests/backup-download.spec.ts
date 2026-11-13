import { expectAccessible } from '../a11y.ts'
import { setUpEmail, tearDownEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Downloading a backup from the Backups card (decision 0003 point 10). The test instance has no bucket (no SHADE_BACKUP_URL), so
 * the screens are driven with the bucket's answers given in the browser: the list, signing in again, and the form post
 * that saves the file. What the server itself refuses is checked against the instance at the end. The streaming and the
 * checks on the way are tested in `apps/api/test/http/controllers/backups.download.test.ts`.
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
  await page.route('**/api/backups/download/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: true } }))
  await page.route(`**/api/backups/${ID}/download/confirm`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    if (body.code !== '123456') return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION', message: 'Sign in again: the password or the second factor is not right', key: 'common.errors.signInAgain' } } })
    return route.fulfill({ json: { ticket: 'the-ticket', expiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  let form = ''
  await page.route(`**/api/backups/${ID}/download`, async (route) => {
    form = route.request().postData() ?? ''
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/x-tar', 'content-disposition': `attachment; filename="${ID}.tar"` }, body: Buffer.alloc(1024) })
  })

  await page.goto('/settings')
  const downloads = page.getByTestId('backups-downloads')
  await expect(downloads).toContainText('Download a backup')
  await expect(downloads).toContainText('Ask whoever runs your server')
  await expectAccessible(page)

  await downloads.getByRole('button', { name: /Download the backup of/ }).click()
  const dialog = page.getByTestId('backup-download')
  await expect(dialog).toContainText(ID)
  await expect(page.getByTestId('backup-download-key-note')).toContainText('never in the admin')
  await expectAccessible(page)
  const confirm = page.getByTestId('backup-download-confirm')
  await expect(confirm).toBeDisabled()

  // A wrong code is said, and nothing is saved.
  await page.getByTestId('backup-download-password').fill('the password')
  await page.getByTestId('backup-download-code').fill('000000')
  await confirm.click()
  await expect(page.getByText('Could not download the backup').first()).toBeVisible()
  expect(form).toBe('')

  await page.getByTestId('backup-download-password').fill('the password')
  await page.getByTestId('backup-download-code').fill('123456')
  const saved = page.waitForEvent('download')
  await confirm.click()
  expect((await saved).suggestedFilename()).toBe(`${ID}.tar`)
  expect(form).toBe('ticket=the-ticket')
  expect(posted.at(-1)).toEqual({ password: 'the password', code: '123456' })
  await expect(page.getByText('The download has started').first()).toBeVisible()
  // The key is in no answer and on no screen.
  await expect(page.locator('body')).not.toContainText('SHADE_BACKUP_KEY=')
})

test('without email set up, the dialog says so and offers no way to confirm', async ({ page }) => {
  await page.route('**/api/backups', route => route.request().method() === 'GET' ? route.fulfill({ json: OVERVIEW }) : route.fallback())
  await page.route('**/api/backups/downloads', route => route.fulfill({ json: [{ id: ID, createdAt: '2026-11-11T03:00:00.000Z', reason: 'schedule', bytes: 3_150_000 }] }))
  await page.route('**/api/backups/download/factors', route => route.fulfill({ json: { twoFactor: true, passkey: false, email: false } }))

  await page.goto('/settings')
  await page.getByTestId('backups-downloads').getByRole('button', { name: /Download the backup of/ }).click()
  const notice = page.getByTestId('backup-download-email-first')
  await expect(notice).toContainText('Set up email before you download a backup')
  await expect(notice.getByRole('link', { name: 'Open Email' })).toHaveAttribute('href', '/email')
  await expect(page.getByTestId('backup-download-confirm')).toHaveCount(0)
  await expect(page.getByTestId('backup-download-password')).toHaveCount(0)
  await expectAccessible(page)
})

test('the server refuses downloads without a bucket, and to anyone but admins', async ({ page, browser }) => {
  await setUpEmail(page.request)
  expect((await page.request.get('/api/backups/downloads')).status()).toBe(404)
  expect((await page.request.post(`/api/backups/${ID}/download`, { form: { ticket: 'made-up' } })).status()).toBe(404)

  const stamp = Date.now()
  const email = `ed-download-${stamp}@voorbeeld.test`
  const password = `download-test-password-${stamp}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Ed Download', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.95' } })
  const ed = await context.newPage()
  await ed.goto('/login')
  await ed.getByLabel('Email').fill(email)
  await ed.getByLabel('Password').fill(password)
  await ed.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(ed).not.toHaveURL(/\/login/)
  expect((await ed.request.get('/api/backups/downloads')).status()).toBe(403)
  expect((await ed.request.get('/api/backups/download/factors')).status()).toBe(403)
  await context.close()
})
