import { expect, test } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'

/*
 * Field rules of custom roles (decision 0010 point 18): an admin sets a field Hidden and another Read only for a role
 * on the Roles screen; a member with that role doesn't see the first, can't change the second, and an API save that
 * tries to change it is refused. The posts are the entry-probe fixture's (decision 0012).
 */
test('a custom role hides one field and makes another read only', async ({ page, browser }) => {
  const stamp = Date.now()
  const key = `writer-${stamp}`
  const email = `writer-${stamp}@example.test`
  const password = `a-long-enough-password-${stamp}`

  // The admin makes the role: posts to view, create and edit, the summary hidden and the date read only.
  await page.goto('/roles')
  await page.getByRole('button', { name: 'New role' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New role' })
  await dialog.getByLabel('Name').fill(`Writer ${stamp}`)
  const actions = dialog.getByTestId('role-actions')
  await actions.getByLabel('Posts: View').check()
  await actions.getByLabel('Posts: Create').check()
  await actions.getByLabel('Posts: Edit').check()
  const fields = dialog.getByTestId('role-fields-entry-probe-posts')
  await fields.getByText('Posts: fields').click()
  // The title can be read only, never hidden: it shows in pickers, the trash and the audit log.
  await expect(fields.getByTestId('role-field-entry-probe-posts-title').getByRole('radio', { name: 'Hidden' })).toBeDisabled()
  await fields.getByTestId('role-field-entry-probe-posts-excerpt').getByRole('radio', { name: 'Hidden' }).check()
  await fields.getByTestId('role-field-entry-probe-posts-date').getByRole('radio', { name: 'Read only' }).check()
  await expect(fields.getByText('2 fields set')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId(`role-${key}`)).toBeVisible()
  const role = (await (await page.request.get('/api/roles')).json() as { key: string, grants: { action: string, fields?: Record<string, string> }[] }[]).find(found => found.key === key)
  expect(role?.grants.filter(grant => grant.fields).map(grant => [grant.action, grant.fields])).toEqual(['collections.entry-probe-posts.create', 'collections.entry-probe-posts.read', 'collections.entry-probe-posts.update'].map(action => [action, { excerpt: 'hidden', date: 'read' }]))

  await createTeamMember(page.request, { email, name: 'Wim Writer', role: 'editor', password, customRole: key })
  const created = await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Fietsen ${stamp}`, slug: `fietsen-${stamp}`, date: '2026-11-01', excerpt: `Geheime samenvatting ${stamp}` } } })
  expect(created.status()).toBe(201)
  const post = await created.json() as { id: string }

  // Wim signs in, from an address of his own (the sign-in rate limit counts per address).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.143' } })
  const wim = await context.newPage()
  await signIn(wim, email, password)
  await wim.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(wim.getByLabel('Title')).toHaveValue(`Fietsen ${stamp}`)
  // The summary is not shown, nor what it holds; the date is shown, disabled, with a note screen readers read with it.
  await expect(wim.getByLabel('Summary')).toHaveCount(0)
  await expect(wim.getByText(`Geheime samenvatting ${stamp}`)).toHaveCount(0)
  const date = wim.getByLabel('Date')
  await expect(date).toBeDisabled()
  await expect(date).toHaveAccessibleDescription(/Read only/)

  // Saving the fields he may change keeps the others as they were.
  await wim.getByLabel('Title').fill(`Fietsen in de stad ${stamp}`)
  await wim.getByRole('button', { name: 'Save draft' }).click()
  await expect(wim.getByText('Draft saved', { exact: true })).toBeVisible()
  const stored = await (await page.request.get(`/api/collections/entry-probe-posts/${post.id}`)).json() as { data: Record<string, unknown>, meta: { latestVersionId: string } }
  expect(stored.data).toMatchObject({ title: `Fietsen in de stad ${stamp}`, date: '2026-11-01', excerpt: `Geheime samenvatting ${stamp}` })

  // The API refuses a save that changes the read-only date, naming it, and its answers leave the summary out.
  const read = await (await wim.request.get(`/api/collections/entry-probe-posts/${post.id}`)).json() as { data: Record<string, unknown> }
  expect(read.data).not.toHaveProperty('excerpt')
  const refused = await wim.request.put(`/api/collections/entry-probe-posts/${post.id}`, { data: { data: { ...read.data, date: '2027-01-01' }, baseVersionId: stored.meta.latestVersionId } })
  expect(refused.status()).toBe(422)
  expect(JSON.stringify(await refused.json())).toContain('data.date')
  await context.close()
})
