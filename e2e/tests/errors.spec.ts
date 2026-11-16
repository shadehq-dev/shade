import { createDb } from '@shadestack/core/db'
import { expectAccessible } from '../a11y.ts'
import { expect, test, type APIRequestContext } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { e2eDatabaseName } from '../servers.ts'

/** Runs SQL on this worker's database: a delivery that gave up after all its tries takes half an hour to make. */
async function onDatabase<T>(run: (sql: ReturnType<typeof createDb>['$client']) => Promise<T>): Promise<T> {
  const url = new URL(process.env.E2E_DATABASE_URL ?? testDatabaseUrl())
  url.pathname = `/${e2eDatabaseName(url.pathname.slice(1), test.info().parallelIndex)}`
  const db = createDb(url.toString(), { max: 1 })
  try {
    return await run(db.$client)
  } finally {
    await db.$client.end()
  }
}

/** The site's origin, from the Site URL setting: the only origin the site error endpoint takes reports from. */
async function siteOrigin(request: APIRequestContext): Promise<string> {
  const settings = await (await request.get('/api/settings')).json() as { siteUrl: string }
  return new URL(settings.siteUrl).origin
}

/** A browser error from the site, as `reportErrors()` in @shadestack/client sends it. */
const reportFromSite = (request: APIRequestContext, origin: string, message: string) => request.post('/api/v1/user/errors', {
  headers: { 'origin': origin, 'content-type': 'text/plain' },
  data: JSON.stringify({ name: 'TypeError', message, stack: `TypeError: ${message}\n    at pay (${origin}/_astro/shop.js:1:10)`, path: '/winkel?email=ann@example.org' })
})

test('an admin reads the site\'s errors, resolves one, and sees it open again when it happens again', async ({ page }) => {
  const origin = await siteOrigin(page.request)
  const message = `Checkout broke ${Date.now()}`
  // From another site, or without an origin, it is refused (apps/api/test/http/errors.test.ts).
  expect((await reportFromSite(page.request, origin, message)).status()).toBe(204)

  await page.goto('/errors')
  await expect(page.getByRole('heading', { name: 'Errors' }).first()).toBeVisible()
  const row = page.getByTestId('error-groups').getByRole('row').filter({ hasText: message })
  await expect(row).toBeVisible()
  await expect(row.getByText('Site', { exact: true })).toBeVisible()
  // The page's path only: the query string with the address never reached the log.
  await expect(row.getByText('/winkel', { exact: true })).toBeVisible()
  await expect(page.getByText('ann@example.org')).toHaveCount(0)
  await expectAccessible(page)

  await row.getByRole('button', { name: 'Details: TypeError' }).click()
  const details = page.getByRole('dialog')
  await expect(details.getByText(`at pay (${origin}/_astro/shop.js:1:10)`)).toBeVisible()
  await expectAccessible(page)
  await details.getByRole('button', { name: 'Resolve' }).click()
  await expect(page.getByText('Resolved. It opens again if it happens again.').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(row).toHaveCount(0)

  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Resolved' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(row.getByText('Resolved', { exact: true })).toBeVisible()

  // The same error again: back among the open ones, by taking the Status filter's chip off.
  expect((await reportFromSite(page.request, origin, message)).status()).toBe(204)
  await page.getByRole('button', { name: 'Remove the filter: Status: Resolved' }).click()
  await expect(row.getByText('Happened again')).toBeVisible()
  await expect(row.getByRole('cell', { name: '2', exact: true })).toBeVisible()
})

test('editors never see the error log, and a failed sign-in is audited', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `ed-errors-${stamp}@voorbeeld.test`
  const password = `errors-test-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Errors', role: 'editor', password })

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.54' } })
  const ed = await context.newPage()
  await signIn(ed, email, `${password}-wrong`, { stays: true })
  await expect(ed.getByText(/Invalid email or password/).first()).toBeVisible()
  await ed.getByLabel('Password').fill(password)
  await ed.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(ed).not.toHaveURL(/\/login/)
  // No link; the API refuses them the log, the alerts and their rules, and resolving (the route sweep,
  // apps/api/test/sweep/access-table.ts; errors.test.ts and alerts.test.ts in shade/test/features/errors/server).
  await expect(ed.getByRole('link', { name: 'Errors', exact: true })).toHaveCount(0)
  await context.close()

  const failed = await (await page.request.get('/api/audit', { params: { action: 'team.login-failed', perPage: 100 } })).json() as { items: { meta: { email: string, ipHash: string | null } }[] }
  const mine = failed.items.find(item => item.meta.email === email)
  expect(mine?.meta.ipHash).toBeTruthy()
  expect(JSON.stringify(failed.items)).not.toContain('203.0.113.54')
})

test('an admin switches alert rules in Settings, and the alerts job lists what it saw', async ({ page }) => {
  test.slow()
  await page.goto('/settings')
  const card = page.getByText('Security alerts', { exact: true }).first()
  await expect(card).toBeVisible()
  const newToken = page.getByRole('switch', { name: 'A new API token' })
  await expect(newToken).toBeChecked()
  await newToken.click()
  await expect(page.getByText('Alerts updated').first()).toBeVisible()
  await page.reload()
  await expect(page.getByRole('switch', { name: 'A new API token' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'A new API token' }).click()
  await expect(page.getByText('Alerts updated').first()).toBeVisible()
  await expectAccessible(page)

  // A new token: the job (every minute) raises an alert, listed on the Errors screen.
  const created = await page.request.post('/api/tokens', { data: { name: `Alert check ${Date.now()}`, kind: 'read' } })
  expect(created.ok()).toBe(true)
  await expect.poll(async () => {
    const alerts = await (await page.request.get('/api/errors/alerts')).json() as { rule: string }[]
    return alerts.some(alert => alert.rule === 'new-token')
  }, { timeout: 100_000, intervals: [5_000] }).toBe(true)
  await page.goto('/errors')
  await expect(page.getByTestId('security-alerts').getByText('A new API token').first()).toBeVisible()
  await expectAccessible(page)
})

test('an admin sees a delivery of an event that gave up, and sends it again (decision 0051)', async ({ page }) => {
  // A change of an entry is an event; search hears it durably. Its delivery is made to have given up.
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Delivery ${Date.now()}`,
    fields: [{ label: 'Naam', type: 'text', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  await onDatabase(async (sql) => {
    const [event] = await sql<{ id: string }[]>`select id from events where subject_id = ${created.id} and name = 'entries.entry.saved'`
    await sql`update queue_outbox set finished_at = now(), outcome = 'gave-up', attempts = 6, error = 'The index was away', payload = '{}'
      where event_id = ${event!.id} and queue = 'events:search.index'`
  })

  await page.goto('/errors#failed-deliveries')
  const section = page.getByTestId('failed-deliveries')
  const row = section.getByRole('row').filter({ hasText: created.id })
  await expect(row).toBeVisible()
  await expect(row.getByText('entries.entry.saved')).toBeVisible()
  await expect(row.getByText('search.index')).toBeVisible()
  await expect(row.getByText('The index was away')).toBeVisible()
  await expectAccessible(page)

  await row.getByRole('button', { name: 'Resend entries.entry.saved to search.index' }).click()
  await expect(page.getByText('Sent again').first()).toBeVisible()
  await expect(row).toHaveCount(0)
  const audit = await (await page.request.get('/api/audit?action=events.resend')).json() as { items: { action: string }[] }
  expect(audit.items[0]).toMatchObject({ action: 'events.resend' })
})
