import { expect, test, type Browser } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'

/*
 * Team groups and entry limits of custom roles (decision 0006 point 17): an admin makes a group on the Team screen and a
 * custom role limited to "Their group's entries" on the Roles screen, and puts a post in the group from the entry
 * editor. A member of another group can view the post but not change it; a member of the same group can. The posts are
 * the entry-probe fixture's (decision 0013).
 */
test('a custom role limited to the group\'s entries: another group views, the same group edits', async ({ page, browser }) => {
  const stamp = Date.now()
  const key = `desk-${stamp}`
  const password = `a-long-enough-password-${stamp}`
  const north = `North ${stamp}`

  // The role: posts to view, create, edit and publish, limited to the group's entries.
  await page.goto('/roles')
  await page.getByRole('button', { name: 'New role' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New role' })
  await dialog.getByLabel('Name').fill(`Desk ${stamp}`)
  const actions = dialog.getByTestId('role-actions')
  for (const action of ['View', 'Create', 'Edit', 'Publish']) await actions.getByLabel(`Posts: ${action}`).check()
  await dialog.getByTestId('role-entries-entry-probe-posts').getByRole('radio', { name: 'Their group’s entries' }).check()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId(`role-${key}`)).toBeVisible()
  const role = (await (await page.request.get('/api/roles')).json() as { key: string, entryLimits: unknown }[]).find(found => found.key === key)
  expect(role?.entryLimits).toEqual({ 'entry-probe-posts': 'group' })

  await createTeamMember(page.request, { email: `ann-${stamp}@example.test`, name: `Ann ${stamp}`, role: 'editor', password, customRole: key })
  const bob = await createTeamMember(page.request, { email: `bob-${stamp}@example.test`, name: `Bob ${stamp}`, role: 'editor', password, customRole: key })
  // Bob is in another group.
  expect((await page.request.post('/api/team/groups', { data: { name: `South ${stamp}`, members: [bob.id] } })).status()).toBe(201)

  // The admin makes the group North with Ann, on the Team screen's Groups tab.
  await page.goto('/team?role=groups')
  await page.getByRole('button', { name: 'New group' }).click()
  const groupDialog = page.getByRole('dialog', { name: 'New group' })
  await groupDialog.getByLabel('Name').fill(north)
  await groupDialog.getByTestId('group-members').click()
  await page.getByRole('option', { name: `Ann ${stamp}` }).click()
  await page.keyboard.press('Escape')
  await groupDialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId(`group-${north}`)).toContainText(`Ann ${stamp}`)

  // A post by the admin, put in North from the entry editor.
  const created = await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Fietsen ${stamp}`, slug: `fietsen-${stamp}` } } })
  expect(created.status()).toBe(201)
  const post = await created.json() as { id: string, meta: { latestVersionId: string } }
  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  await page.getByTestId('entry-groups').click()
  await page.getByRole('option', { name: north }).click()
  await expect(page.getByText('Groups saved', { exact: true })).toBeVisible()
  const groups = await (await page.request.get('/api/team/groups')).json() as { id: string, name: string }[]
  expect(await (await page.request.get(`/api/collections/entry-probe-posts/${post.id}/groups`)).json()).toEqual([groups.find(group => group.name === north)!.id])

  // Bob, of South, views the post, marked, with nothing that changes it; the API refuses a save.
  const bobPage = await memberPage(browser, `bob-${stamp}@example.test`, password, '203.0.113.171')
  await bobPage.goto('/collections/entry-probe-posts')
  await expect(bobPage.getByRole('row').filter({ hasText: `Fietsen ${stamp}` }).getByTestId('entry-limited')).toBeVisible()
  await bobPage.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(bobPage.getByLabel('Title')).toHaveValue(`Fietsen ${stamp}`)
  await expect(bobPage.getByTestId('entry-limited')).toContainText('You can view this post, not change it')
  await expect(bobPage.getByLabel('Title')).toBeDisabled()
  await expect(bobPage.getByTestId('entry-publish')).toHaveCount(0)
  const refused = await bobPage.request.put(`/api/collections/entry-probe-posts/${post.id}`, { data: { data: { title: 'Mine now', slug: `fietsen-${stamp}` }, baseVersionId: post.meta.latestVersionId } })
  expect(refused.status()).toBe(403)
  expect(await refused.text()).toContain('of your groups')
  await bobPage.context().close()

  // Ann, of North, edits it.
  const annPage = await memberPage(browser, `ann-${stamp}@example.test`, password, '203.0.113.172')
  await annPage.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(annPage.getByTestId('entry-limited')).toHaveCount(0)
  await annPage.getByLabel('Title').fill(`Fietsen in de stad ${stamp}`)
  await annPage.getByRole('button', { name: 'Save draft' }).click()
  await expect(annPage.getByText('Draft saved', { exact: true })).toBeVisible()
  await annPage.context().close()
})

/** A team member signed in, from an address of their own (the sign-in rate limit counts per address). */
async function memberPage(browser: Browser, email: string, password: string, address: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': address } })
  const page = await context.newPage()
  await signIn(page, email, password)
  return page
}
