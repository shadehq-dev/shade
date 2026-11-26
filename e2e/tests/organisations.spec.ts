import { expect, test } from '../test.ts'
import { setUpEmail, onDatabase } from '../helpers.ts'

/*
 * Organisations (decision 0009) on the built admin and API: the team starts one naming a confirmed account as its owner,
 * the owner sees it on the account API, the team invites and withdraws, changes a Membership, and deletes it after a
 * confirm that says what goes. Accepting an invitation's link is tested on Postgres (organisations.test.ts): the link
 * travels only by email.
 */
test('the team starts an organisation, its owner sees it on the site, and the team deletes it', async ({ page, playwright, baseURL }) => {
  await setUpEmail(page.request)
  expect((await page.request.put('/api/accounts/settings', { data: { enabled: true } })).ok()).toBe(true)
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin
  const stamp = Date.now()
  const name = `Voorbeeld Holding ${stamp}`
  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const email = `owner-${stamp}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/account/sign-up', { data: { name: 'Olga Owner', email, password } })).ok()).toBe(true)
    await onDatabase(sql => sql.unsafe('update account_logins set email_verified = true where email = $1', [email]))
    expect((await visitor.post('/api/v1/account/sign-in', { data: { email, password } })).ok()).toBe(true)
    // Starting one from the site waits for the team's setting.
    expect((await visitor.post('/api/v1/account/organisations', { data: { name: 'Mine' } })).status()).toBe(403)

    await page.goto('/organisations')
    await page.getByRole('button', { name: 'Start an organisation' }).click()
    const dialog = page.getByRole('dialog', { name: 'Start an organisation' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
    await dialog.getByRole('textbox', { name: 'First owner\'s email address' }).fill(email)
    await dialog.getByRole('button', { name: 'Start an organisation' }).click()
    await expect(page).toHaveURL(/\/organisations\/[0-9a-f-]{36}$/)
    const members = page.getByTestId('organisation-members')
    await expect(members.getByRole('row', { name: /Olga Owner/ })).toBeVisible()
    await expect(members.getByRole('combobox', { name: 'Membership of Olga Owner' })).toContainText('Owner')

    // The owner sees it on the account API, with their place.
    const mine = await visitor.get('/api/v1/account/organisations')
    expect(mine.ok()).toBe(true)
    expect(await mine.json()).toEqual([expect.objectContaining({ name, rank: 'owner' })])

    // An invitation, shown until withdrawn.
    const invites = page.getByTestId('organisation-invites')
    await invites.getByRole('textbox', { name: 'Email' }).fill(`bea-${stamp}@voorbeeld.test`)
    await invites.getByRole('button', { name: 'Invite' }).click()
    await expect(page.getByText('Invitation sent').first()).toBeVisible()
    await expect(invites.getByRole('row', { name: new RegExp(`bea-${stamp}`) })).toContainText('Member')
    await invites.getByRole('button', { name: `Withdraw the invitation to bea-${stamp}@voorbeeld.test` }).click()
    await expect(page.getByText('Invitation withdrawn').first()).toBeVisible()
    await expect(invites.getByRole('row', { name: new RegExp(`bea-${stamp}`) })).toHaveCount(0)

    // The last owner keeps their place.
    await members.getByRole('combobox', { name: 'Membership of Olga Owner' }).click()
    await page.getByRole('option', { name: 'Manager' }).click()
    await expect(page.getByText('An organisation keeps an owner: make someone else owner first').first()).toBeVisible()

    // Deleting says what goes, then removes it for good; the account stays.
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: `Delete ${name}?` })
    await expect(confirm).toContainText('This deletes: Organisation members: 1.')
    await confirm.getByRole('button', { name: 'Delete organisation' }).click()
    await expect(page).toHaveURL(/\/organisations$/)
    expect(await (await visitor.get('/api/v1/account/organisations')).json()).toEqual([])
    const audit = await (await page.request.get('/api/audit?action=accounts.organisations')).json() as { items: { summary: string }[] }
    expect(audit.items.map(entry => entry.summary)).toEqual(expect.arrayContaining(['Started an organisation', 'Invited someone as member', 'Withdrew an invitation', 'Deleted an organisation']))
  } finally {
    await visitor.dispose()
  }
})

test('an account starts its own organisation where the team allows it, and an account’s row lists its organisations', async ({ page, playwright, baseURL }) => {
  await setUpEmail(page.request)
  expect((await page.request.put('/api/accounts/settings', { data: { enabled: true } })).ok()).toBe(true)
  await page.goto('/accounts')
  await page.getByRole('switch', { name: 'Accounts may start organisations' }).click()
  await expect(page.getByText('Setting saved').first()).toBeVisible()
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin
  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const stamp = Date.now()
    const email = `starter-${stamp}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/account/sign-up', { data: { name: 'Sam Starter', email, password } })).ok()).toBe(true)
    await onDatabase(sql => sql.unsafe('update account_logins set email_verified = true where email = $1', [email]))
    expect((await visitor.post('/api/v1/account/sign-in', { data: { email, password } })).ok()).toBe(true)
    const made = await visitor.post('/api/v1/account/organisations', { data: { name: `Sam BV ${stamp}` } })
    expect(made.status()).toBe(201)
    expect(await made.json()).toMatchObject({ name: `Sam BV ${stamp}`, rank: 'owner' })

    await page.reload()
    await page.getByPlaceholder('Search name or email…').fill(email)
    await page.getByRole('row', { name: new RegExp(email) }).getByRole('button', { name: 'Actions for Sam Starter' }).click()
    await page.getByRole('menuitem', { name: 'Organisations' }).click()
    const dialog = page.getByRole('dialog', { name: 'Organisations of Sam Starter' })
    await expect(dialog.getByRole('link', { name: `Sam BV ${stamp}` })).toBeVisible()
    await expect(dialog).toContainText('Owner')
  } finally {
    await page.request.put('/api/accounts/settings', { data: { createOrganisations: false } })
    await visitor.dispose()
  }
})
