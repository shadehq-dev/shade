import { expect, test } from '../test.ts'
import { createTeamMember } from '../helpers.ts'

test('creates a read token, shows it once, and revokes it', async ({ page }) => {
  const name = `Site build ${Date.now()}`
  await page.goto('/tokens')
  await page.getByRole('link', { name: 'New token' }).click()
  const modal = page.getByRole('main')
  await modal.getByLabel('Name').fill(name)
  await modal.getByRole('button', { name: 'Create token' }).click()

  // The value is shown once, and it works on the read API.
  await expect(modal.getByRole('button', { name: 'Done' })).toBeVisible()
  const value = await modal.getByRole('textbox').inputValue()
  expect(value.length).toBeGreaterThan(20)
  const response = await page.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${value}` } })
  expect(response.status()).toBe(200)
  await modal.getByRole('button', { name: 'Done' }).click()

  const row = page.getByRole('row', { name: new RegExp(name) })
  await expect(row).toBeVisible()
  await expect(row.getByText(value)).toHaveCount(0)

  await row.getByRole('button', { name: `Revoke: ${name}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  // Rows are hidden from assistive tech while the dialog is open: wait for it to close first.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toHaveCount(0)
  expect((await page.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${value}` } })).status()).toBe(401)
})

/*
 * The site's token is a build token: it reads like a read token, and a module may take builds' reports with it (the
 * website module's builds, decision 0012, has its own browser test of that).
 */
test('creates a build token that reads like a read token', async ({ page }) => {
  const name = `Site runner ${Date.now()}`
  await page.goto('/tokens')
  await page.getByRole('link', { name: 'New token' }).click()
  const modal = page.getByRole('main')
  await modal.getByLabel('Name').fill(name)
  await modal.getByRole('combobox', { name: 'Kind' }).click()
  await page.getByRole('option', { name: 'Build (website build)' }).click()
  await modal.getByRole('button', { name: 'Create token' }).click()

  await expect(modal.getByRole('button', { name: 'Done' })).toBeVisible()
  const value = await modal.getByRole('textbox').inputValue()
  expect((await page.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${value}` } })).status()).toBe(200)
  await modal.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Build')
})

test('marks the tokens of a deactivated user, and does not offer that user', async ({ page }) => {
  const stamp = Date.now()
  const user = await createTeamMember(page.request, { email: `bouw-${stamp}@example.test`, name: `Bouw ${stamp}`, role: 'editor' })
  const name = `Bouwtoken ${stamp}`
  expect((await page.request.post('/api/tokens', { data: { name, kind: 'read', teamMemberId: user.id } })).ok()).toBe(true)
  expect((await page.request.patch(`/api/team/${user.id}`, { data: { active: false } })).ok()).toBe(true)

  await page.goto('/tokens')
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Team member deactivated')
  await page.getByRole('link', { name: 'New token' }).click()
  await page.getByRole('main').getByRole('combobox', { name: 'Acts as' }).click()
  await expect(page.getByRole('option', { name: new RegExp(`Bouw ${stamp}`) })).toHaveCount(0)
})

/*
 * Data tokens (decision 0010): another system gets the collections it may read or write, and nothing else.
 */
test('creates a data token for the posts that another system can write with (the entry-probe fixture\'s)', async ({ page }) => {
  const name = `CRM ${Date.now()}`
  await page.goto('/tokens')
  await page.getByRole('link', { name: 'New token' }).click()
  const modal = page.getByRole('main')
  await modal.getByLabel('Name').fill(name)
  await modal.getByRole('combobox', { name: 'Kind' }).click()
  await page.getByRole('option', { name: 'Data (other systems)' }).click()
  await modal.getByRole('combobox', { name: 'Posts: Collections' }).click()
  await page.getByRole('option', { name: 'Read and write' }).click()
  await modal.getByRole('button', { name: 'Create token' }).click()

  await expect(modal.getByRole('button', { name: 'Done' })).toBeVisible()
  const value = await modal.getByRole('textbox').inputValue()
  const headers = { authorization: `Bearer ${value}` }
  const created = await page.request.post('/api/v1/data/collections/entry-probe-posts', { headers, data: { data: { title: `Uit de CRM ${Date.now()}`, slug: `crm-${Date.now()}`, date: '2026-12-01' } } })
  expect(created.status()).toBe(201)
  expect((await page.request.get('/api/v1/data/collections/entry-probe-pages', { headers })).status()).toBe(403)
  await modal.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Posts: Read and write')
})

/*
 * Automation tokens (decision 0010 point 14): an admin's own trusted script, such as the workspace's `pnpm site:content`,
 * on the admin API as the admin, with only the actions chosen, and always expiring.
 */
test('creates an automation token that may use the admin API with only the actions chosen', async ({ page, playwright, baseURL }) => {
  const name = `Content import ${Date.now()}`
  await page.goto('/tokens')
  await page.getByRole('link', { name: 'New token' }).click()
  const modal = page.getByRole('main')
  await modal.getByLabel('Name').fill(name)
  await modal.getByRole('combobox', { name: 'Kind' }).click()
  await page.getByRole('option', { name: 'Automation (trusted script)' }).click()
  // It acts as whoever makes it, and never without an expiry.
  await expect(modal.getByText('Always you: an automation token acts as the team member who makes it.')).toBeVisible()
  await modal.getByRole('combobox', { name: 'Expires' }).click()
  await expect(page.getByRole('option', { name: 'Never' })).toHaveCount(0)
  await page.getByRole('option', { name: 'In 30 days' }).click()
  // Only the admin's own actions, never the team's or the tokens'.
  const actions = modal.getByTestId('token-actions-picker')
  await expect(actions.getByLabel('Media: View')).toBeVisible()
  await expect(actions.getByText('team', { exact: true })).toHaveCount(0)
  await expect(actions.getByText('tokens', { exact: true })).toHaveCount(0)
  await actions.getByLabel('Media: View').check()
  await expect(modal.getByTestId('token-summary-count')).toHaveText('1 action')
  await modal.getByRole('button', { name: 'Create token' }).click()

  await expect(modal.getByRole('button', { name: 'Done' })).toBeVisible()
  const value = await modal.getByRole('textbox').inputValue()
  // A script has no cookie: a fresh context, with only the token.
  const script = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { authorization: `Bearer ${value}` } })
  expect((await script.get('/api/media')).status()).toBe(200)
  expect((await script.get('/api/settings')).status()).toBe(403)
  expect((await script.get('/api/tokens')).status()).toBe(401)
  expect((await script.get('/api/auth/me')).status()).toBe(401)
  // Not a token of the read API either.
  expect((await script.get('/api/v1/content/site')).status()).toBe(401)
  await modal.getByRole('button', { name: 'Done' }).click()

  const row = page.getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('Automation')
  await expect(row.getByTestId('token-actions')).toHaveText('1 action')
  // It expires, and has the one action chosen (the row says "Never" only under Last used, read before the script ran).
  const listed = (await (await page.request.get('/api/tokens')).json() as { name: string, expiresAt: string | null, actions: string[] }[]).find(token => token.name === name)
  expect(listed).toMatchObject({ actions: ['media.read'], expiresAt: expect.any(String) })

  await row.getByRole('button', { name: `Revoke: ${name}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await script.get('/api/media')).status()).toBe(401)
  await script.dispose()
})

/*
 * The actions of an automation token are chosen on a page of their own: presets, a search, one group per name and a
 * summary of what is picked.
 */
test('chooses the actions of an automation token with presets, search and a summary', async ({ page }) => {
  await page.goto('/tokens/new')
  const main = page.getByRole('main')
  await main.getByRole('combobox', { name: 'Kind' }).click()
  await page.getByRole('option', { name: 'Automation (trusted script)' }).click()
  const picker = main.getByTestId('token-actions-picker')
  await expect(main.getByTestId('token-summary-count')).toHaveText('0 actions')

  // A preset picks what fits, and says so in the summary; it shows as on.
  await main.getByTestId('token-preset-readOnly').click()
  await expect(main.getByTestId('token-preset-readOnly')).toHaveAttribute('aria-pressed', 'true')
  await expect(picker.getByLabel('Media: View')).toBeChecked()
  await expect(main.getByTestId('token-summary-count')).not.toHaveText('0 actions')
  await main.getByRole('button', { name: 'Clear' }).click()
  await expect(main.getByTestId('token-summary-count')).toHaveText('0 actions')

  // The search narrows the groups.
  await main.getByTestId('token-actions-search').fill('Media')
  await expect(picker.getByLabel('Media: View')).toBeVisible()
  await expect(picker.getByLabel('Redirects: View')).toHaveCount(0)
  await main.getByTestId('token-actions-search').fill('no such action anywhere')
  await expect(main.getByTestId('action-picker-empty')).toBeVisible()
  await main.getByTestId('token-actions-search').fill('')
  await expect(picker.getByTestId('action-group-media')).toHaveCount(1)
})
