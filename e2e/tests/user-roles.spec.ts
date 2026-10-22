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
 * User roles (decision 0011) on the built admin and API, with core's user-probe fixture installed as a package
 * (e2e/server.ts): an admin gives a user the helper role of one place on the user's screen, the user reads
 * that place's tasks through the plugin, and taking the role away refuses the same session at once.
 */
test('an admin gives and takes a user’s role on the user’s screen; the plugin’s route follows at once', async ({ page, playwright, baseURL }) => {
  await setUpEmail(page.request)
  expect((await page.request.put('/api/users/settings', { data: { enabled: true } })).ok()).toBe(true)
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin
  const place = `Voorbeeld ${Date.now()}`
  await onDatabase(async (sql) => {
    const [row] = await sql.unsafe<{ id: string }[]>('insert into user_probe_places (name) values ($1) returning id', [place])
    await sql.unsafe('insert into user_probe_tasks (place_id, text) values ($1, $2)', [row!.id, `${place}: sweep the floor`])
  })

  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const email = `helper-${Date.now()}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/visitor/auth/sign-up/email', { data: { name: 'Hanna Helper', email, password } })).ok()).toBe(true)
    await onDatabase(sql => sql.unsafe('update users set email_verified = true where email = $1', [email]))
    expect((await visitor.post('/api/v1/visitor/auth/sign-in/email', { data: { email, password } })).ok()).toBe(true)
    // No role yet: core refuses before the plugin's code runs.
    expect((await visitor.get('/api/v1/visitor/user-probe/tasks')).status()).toBe(403)

    await page.goto('/users')
    await page.getByPlaceholder('Search name or email…').fill(email)
    const row = page.getByRole('row', { name: new RegExp(email) })
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Roles' }).click()
    const dialog = page.getByRole('dialog', { name: 'Roles of Hanna Helper' })
    await expect(dialog.getByText('No roles.')).toBeVisible()
    await dialog.getByTestId('user-role-select').click()
    await page.getByRole('option', { name: 'user-probe:keeper' }).click()
    // A role whose members give roles says so: giving it raises a security alert.
    await expect(dialog.getByText('Members of this role may give others these roles themselves: user-probe:helper')).toBeVisible()
    await dialog.getByTestId('user-role-select').click()
    await page.getByRole('option', { name: 'user-probe:helper' }).click()
    await expect(dialog.getByText('Members may: user-probe.tasks.read')).toBeVisible()
    await dialog.getByTestId('user-role-scope').click()
    await page.getByRole('option', { name: place }).click()
    await dialog.getByRole('button', { name: 'Give role' }).click()
    await expect(page.getByText('Role given').first()).toBeVisible()
    await expect(dialog.getByTestId('user-role-user-probe:helper')).toContainText(place)
    await expect(dialog.getByTestId('user-role-user-probe:helper')).toContainText('Given by')

    const tasks = await visitor.get('/api/v1/visitor/user-probe/tasks')
    expect(tasks.status()).toBe(200)
    expect((await tasks.json() as { text: string }[]).map(task => task.text)).toEqual([`${place}: sweep the floor`])

    await dialog.getByRole('button', { name: 'Take away user-probe:helper' }).click()
    await expect(page.getByText('Role taken away').first()).toBeVisible()
    await expect(dialog.getByText('No roles.')).toBeVisible()
    // The same session, refused on its next request.
    expect((await visitor.get('/api/v1/visitor/user-probe/tasks')).status()).toBe(403)

    // Both changes are in the audit log.
    const audit = await (await page.request.get('/api/audit?action=users.roles')).json() as { items: { summary: string }[] }
    expect(audit.items.map(entry => entry.summary).slice(0, 2)).toEqual([expect.stringMatching(/^Took the user role user-probe:helper in places /), expect.stringMatching(/^Gave the user role user-probe:helper in places /)])

    // A keeper membership from before the plugin gave keepers a place: it gives nothing, and the admin sees it marked.
    await onDatabase(sql => sql.unsafe('insert into user_memberships (user_id, role) select id, \'user-probe:keeper\' from users where email = $1', [email]))
    expect((await visitor.get('/api/v1/visitor/user-probe/tasks')).status()).toBe(403)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Roles' }).click()
    await expect(dialog.getByTestId('user-role-user-probe:keeper')).toContainText('The plugin changed this role: it gives nothing now')
    await dialog.getByRole('button', { name: 'Take away user-probe:keeper' }).click()
    await expect(dialog.getByText('No roles.')).toBeVisible()
  } finally {
    await visitor.dispose()
  }
})
