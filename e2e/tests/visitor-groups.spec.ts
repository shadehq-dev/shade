import { createDb } from '@shadestack/core/db'
import { expect, test } from '../test'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { setUpEmail } from '../helpers'
import { e2eDatabaseName } from '../servers'

/** Runs SQL on this worker's database: what the email links and a plugin's own screens would do here. */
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

/*
 * Visitor groups (decision 0070) on the built admin and API, with core's visitor-probe fixture installed as a package
 * (e2e/server.ts): an admin gives a visitor the helper group of one place on the visitor's screen, the visitor reads
 * that place's tasks through the plugin, and taking the group away refuses the same session at once.
 */
test('an admin gives and takes a visitor’s group on the visitor’s screen; the plugin’s route follows at once', async ({ page, playwright, baseURL }) => {
  await setUpEmail(page.request)
  expect((await page.request.put('/api/visitors/settings', { data: { enabled: true } })).ok()).toBe(true)
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin
  const place = `Voorbeeld ${Date.now()}`
  await onDatabase(async (sql) => {
    const [row] = await sql.unsafe<{ id: string }[]>('insert into visitor_probe_places (name) values ($1) returning id', [place])
    await sql.unsafe('insert into visitor_probe_tasks (place_id, text) values ($1, $2)', [row!.id, `${place}: sweep the floor`])
  })

  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const email = `helper-${Date.now()}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/visitor/auth/sign-up/email', { data: { name: 'Hanna Helper', email, password } })).ok()).toBe(true)
    await onDatabase(sql => sql.unsafe('update visitors set email_verified = true where email = $1', [email]))
    expect((await visitor.post('/api/v1/visitor/auth/sign-in/email', { data: { email, password } })).ok()).toBe(true)
    // No group yet: core refuses before the plugin's code runs.
    expect((await visitor.get('/api/v1/visitor/visitor-probe/tasks')).status()).toBe(403)

    await page.goto('/visitors')
    await page.getByPlaceholder('Search name or email…').fill(email)
    const row = page.getByRole('row', { name: new RegExp(email) })
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Groups' }).click()
    const dialog = page.getByRole('dialog', { name: 'Groups of Hanna Helper' })
    await expect(dialog.getByText('No groups.')).toBeVisible()
    await dialog.getByTestId('visitor-group-select').click()
    await page.getByRole('option', { name: 'visitor-probe:keeper' }).click()
    // A group whose members give groups says so: giving it raises a security alert.
    await expect(dialog.getByText('Members of this group may give others these groups themselves: visitor-probe:helper')).toBeVisible()
    await dialog.getByTestId('visitor-group-select').click()
    await page.getByRole('option', { name: 'visitor-probe:helper' }).click()
    await expect(dialog.getByText('Members may: visitor-probe.tasks.read')).toBeVisible()
    await dialog.getByTestId('visitor-group-scope').click()
    await page.getByRole('option', { name: place }).click()
    await dialog.getByRole('button', { name: 'Give group' }).click()
    await expect(page.getByText('Group given').first()).toBeVisible()
    await expect(dialog.getByTestId('visitor-group-visitor-probe:helper')).toContainText(place)
    await expect(dialog.getByTestId('visitor-group-visitor-probe:helper')).toContainText('Given by')

    const tasks = await visitor.get('/api/v1/visitor/visitor-probe/tasks')
    expect(tasks.status()).toBe(200)
    expect((await tasks.json() as { text: string }[]).map(task => task.text)).toEqual([`${place}: sweep the floor`])

    await dialog.getByRole('button', { name: 'Take away visitor-probe:helper' }).click()
    await expect(page.getByText('Group taken away').first()).toBeVisible()
    await expect(dialog.getByText('No groups.')).toBeVisible()
    // The same session, refused on its next request.
    expect((await visitor.get('/api/v1/visitor/visitor-probe/tasks')).status()).toBe(403)

    // Both changes are in the audit log.
    const audit = await (await page.request.get('/api/audit?action=visitors.groups')).json() as { items: { summary: string }[] }
    expect(audit.items.map(entry => entry.summary).slice(0, 2)).toEqual([expect.stringMatching(/^Took the visitor group visitor-probe:helper in places /), expect.stringMatching(/^Gave the visitor group visitor-probe:helper in places /)])

    // A keeper membership from before the plugin gave keepers a place: it gives nothing, and the admin sees it marked.
    await onDatabase(sql => sql.unsafe('insert into visitor_memberships (visitor_id, group_name) select id, \'visitor-probe:keeper\' from visitors where email = $1', [email]))
    expect((await visitor.get('/api/v1/visitor/visitor-probe/tasks')).status()).toBe(403)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Groups' }).click()
    await expect(dialog.getByTestId('visitor-group-visitor-probe:keeper')).toContainText('The plugin changed this group: it gives nothing now')
    await dialog.getByRole('button', { name: 'Take away visitor-probe:keeper' }).click()
    await expect(dialog.getByText('No groups.')).toBeVisible()
  } finally {
    await visitor.dispose()
  }
})
