import { createDb } from '@shadestack/core/db'
import { expect, test } from '../test.ts'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { setUpEmail } from '../helpers.ts'
import { e2eDatabaseName } from '../servers.ts'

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
 * Account roles (decision 0011) on the built admin and API, with core's account-probe fixture installed as a package
 * (e2e/server.ts): an admin gives an account the helper role of one place on the account's screen, the account reads
 * that place's tasks through the plugin, and taking the role away refuses the same session at once.
 */
test('an admin gives and takes an account’s role on the account’s screen; the plugin’s route follows at once', async ({ page, playwright, baseURL }) => {
  await setUpEmail(page.request)
  expect((await page.request.put('/api/accounts/settings', { data: { enabled: true } })).ok()).toBe(true)
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin
  const place = `Voorbeeld ${Date.now()}`
  await onDatabase(async (sql) => {
    const [row] = await sql.unsafe<{ id: string }[]>('insert into account_probe_places (name) values ($1) returning id', [place])
    await sql.unsafe('insert into account_probe_tasks (place_id, text) values ($1, $2)', [row!.id, `${place}: sweep the floor`])
  })

  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const email = `helper-${Date.now()}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/account/sign-up', { data: { name: 'Hanna Helper', email, password } })).ok()).toBe(true)
    await onDatabase(sql => sql.unsafe('update account_logins set email_verified = true where email = $1', [email]))
    expect((await visitor.post('/api/v1/account/sign-in', { data: { email, password } })).ok()).toBe(true)
    // No role yet: core refuses before the plugin's code runs.
    expect((await visitor.get('/api/v1/account/account-probe/tasks')).status()).toBe(403)

    await page.goto('/accounts')
    await page.getByPlaceholder('Search name or email…').fill(email)
    const row = page.getByRole('row', { name: new RegExp(email) })
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Roles' }).click()
    const dialog = page.getByRole('dialog', { name: 'Roles of Hanna Helper' })
    await expect(dialog.getByText('No roles.')).toBeVisible()
    await dialog.getByTestId('account-role-select').click()
    await page.getByRole('option', { name: 'Account probe: Keeper' }).click()
    // A role whose accounts give roles says so: giving it raises a security alert.
    await expect(dialog.getByText('Accounts with this role may give others these roles themselves: Account probe: Helper')).toBeVisible()
    await dialog.getByTestId('account-role-select').click()
    await page.getByRole('option', { name: 'Account probe: Helper' }).click()
    await expect(dialog.getByText('Accounts with this role may: Tasks read')).toBeVisible()
    await dialog.getByTestId('account-role-scope').click()
    await page.getByRole('option', { name: place }).click()
    await dialog.getByRole('button', { name: 'Give role' }).click()
    await expect(page.getByText('Role given').first()).toBeVisible()
    await expect(dialog.getByTestId('account-role-account-probe:helper')).toContainText(place)
    await expect(dialog.getByTestId('account-role-account-probe:helper')).toContainText('Given by')

    const tasks = await visitor.get('/api/v1/account/account-probe/tasks')
    expect(tasks.status()).toBe(200)
    expect((await tasks.json() as { text: string }[]).map(task => task.text)).toEqual([`${place}: sweep the floor`])

    await dialog.getByRole('button', { name: 'Take away Account probe: Helper' }).click()
    await expect(page.getByText('Role taken away').first()).toBeVisible()
    await expect(dialog.getByText('No roles.')).toBeVisible()
    // The same session, refused on its next request.
    expect((await visitor.get('/api/v1/account/account-probe/tasks')).status()).toBe(403)

    // Both changes are in the audit log.
    const audit = await (await page.request.get('/api/audit?action=accounts.roles')).json() as { items: { summary: string }[] }
    expect(audit.items.map(entry => entry.summary).slice(0, 2)).toEqual([expect.stringMatching(/^Took the account role account-probe:helper in places /), expect.stringMatching(/^Gave the account role account-probe:helper in places /)])

    // A keeper membership from before the plugin gave keepers a place: it gives nothing, and the admin sees it marked.
    await onDatabase(sql => sql.unsafe('insert into account_roles (account_id, role) select id, \'account-probe:keeper\' from accounts where email = $1', [email]))
    expect((await visitor.get('/api/v1/account/account-probe/tasks')).status()).toBe(403)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await row.getByRole('button', { name: 'Actions for Hanna Helper' }).click()
    await page.getByRole('menuitem', { name: 'Roles' }).click()
    await expect(dialog.getByTestId('account-role-account-probe:keeper')).toContainText('The plugin changed this role: it gives nothing now')
    await dialog.getByRole('button', { name: 'Take away Account probe: Keeper' }).click()
    await expect(dialog.getByText('No roles.')).toBeVisible()
  } finally {
    await visitor.dispose()
  }
})
