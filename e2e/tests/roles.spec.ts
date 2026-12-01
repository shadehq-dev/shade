import { expect, test } from '../test.ts'
import { createTeamMember, openSection, signIn } from '../helpers.ts'

/*
 * Custom roles (decision 0010): an admin creates "Blog editor" with only the posts' actions on the Roles screen and
 * gives it to an editor; that editor sees and may do only that. The posts and pages are the entry-probe fixture's
 * (decision 0012).
 */
test('a custom role gives an editor exactly the chosen actions', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `blog-${stamp}@example.test`
  const password = `a-long-enough-password-${stamp}`

  await page.goto('/roles')
  await page.getByRole('button', { name: 'New role' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New role' })
  await dialog.getByLabel('Name').fill(`Blog editor ${stamp}`)
  const actions = dialog.getByTestId('role-actions')
  await actions.getByLabel('Posts: View').check()
  await actions.getByLabel('Posts: Create').check()
  await actions.getByLabel('Posts: Edit').check()
  await expect(actions.getByText('The team, roles, API tokens, the audit log, site settings and plugins stay with admins.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save' }).click()
  const card = page.getByTestId(`role-blog-editor-${stamp}`)
  await expect(card.getByText('3 actions · 0 team members')).toBeVisible()

  // A new editor with the role.
  await createTeamMember(page.request, { email, name: 'Bea Blog', role: 'editor', password, customRole: `blog-editor-${stamp}` })
  await page.goto('/team?role=editor')
  await expect(page.getByText(`Blog editor ${stamp}`).first()).toBeVisible()

  // Bea signs in: posts yes, pages no. From an address of her own, so the suite's sign-ins from one address stay
  // under the sign-in rate limit (ten per address in fifteen minutes).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.36' } })
  const bea = await context.newPage()
  await signIn(bea, email, password)
  const sidebar = await openSection(bea, 'Content')
  await expect(sidebar.getByRole('link', { name: 'Posts' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Pages' })).toHaveCount(0)
  expect((await bea.request.get('/api/collections/entry-probe-posts')).status()).toBe(200)
  expect((await bea.request.get('/api/collections/entry-probe-pages')).status()).toBe(403)
  expect((await bea.request.post('/api/collections/entry-probe-posts', { data: { data: { title: 'By Bea', slug: `by-bea-${stamp}`, date: '2026-12-01' } } })).status()).toBe(201)
  await context.close()
})

test('says when someone else changed the role meanwhile, and reloads it (concurrency pass CP1)', async ({ page }) => {
  const stamp = Date.now()
  const key = `botsing-${stamp}`
  const posts = ['collections.entry-probe-posts.read']
  expect((await page.request.post('/api/roles', { data: { key, name: `Botsing ${stamp}`, description: '', grants: posts.map(action => ({ action })) } })).ok()).toBe(true)
  await page.goto('/roles')
  await page.getByTestId(`role-${key}`).getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: `Edit Botsing ${stamp}` })
  await expect(dialog.getByLabel('Description')).toHaveValue('')

  // Another admin gives the role an action while the dialog is open.
  expect((await page.request.put(`/api/roles/${key}`, { data: { name: `Botsing ${stamp}`, description: 'Hun beschrijving', grants: [...posts, 'collections.entry-probe-posts.update'].map(action => ({ action })) } })).ok()).toBe(true)
  await dialog.getByLabel('Description').fill('Mijn beschrijving')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByTestId('role-conflict')).toContainText('Someone else changed this meanwhile')
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()

  // Reloaded: the dialog shows the role as it is now, and saves from there.
  await dialog.getByRole('button', { name: 'Reload' }).click()
  await expect(dialog.getByLabel('Description')).toHaveValue('Hun beschrijving')
  await expect(dialog.getByTestId('role-conflict')).toHaveCount(0)
  await dialog.getByLabel('Description').fill('Mijn beschrijving')
  await dialog.getByRole('button', { name: 'Save' }).click()
  const card = page.getByTestId(`role-${key}`)
  await expect(card.getByText('Mijn beschrijving')).toBeVisible()
  await expect(card.getByText('2 actions · 0 team members')).toBeVisible()
})

/*
 * Every role in one place (decision 0010 points 3 and 7): the built-in roles read only, and "Why can't they?" answering
 * with decide's reason for a team member and an action.
 */
test('shows the built-in roles read only, and says why a member can\'t do something', async ({ page }) => {
  const stamp = Date.now()
  const role = `posts-only-${stamp}`
  const created = await page.request.post('/api/roles', { data: { key: role, name: `Posts only ${stamp}`, grants: [{ action: 'collections.entry-probe-posts.read' }, { action: 'collections.entry-probe-posts.update' }] } })
  expect(created.ok(), await created.text()).toBe(true)
  await createTeamMember(page.request, { email: `wren-${stamp}@example.test`, name: `Wren ${stamp}`, role: 'editor', password: `a-long-enough-password-${stamp}`, customRole: role })

  await page.goto('/roles')
  const editor = page.getByTestId('role-built-in-editor')
  await expect(editor.getByRole('heading', { name: 'Editor' })).toBeVisible()
  await editor.getByRole('button', { name: 'View' }).click()
  const dialog = page.getByRole('dialog', { name: 'Editor' })
  await expect(dialog.getByTestId('role-built-in')).toHaveText('A built-in role can’t be changed. Make a custom role to give an editor other actions.')
  await expect(dialog.getByRole('button', { name: 'Save' })).toHaveCount(0)
  await expect(dialog.getByTestId('role-actions').getByLabel('Posts: Edit')).toBeChecked()
  await expect(dialog.getByTestId('role-actions').getByLabel('Posts: Edit')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  const why = page.getByTestId('role-why')
  await why.getByTestId('role-why-member').click()
  await page.getByPlaceholder('Search…').last().fill(`Wren ${stamp}`)
  await page.getByRole('option', { name: `Wren ${stamp}` }).click()
  await why.getByTestId('role-why-action').click()
  await page.getByPlaceholder('Search…').last().fill('Posts: Publish')
  await page.getByRole('option', { name: 'Posts: Publish' }).click()
  await why.getByTestId('role-why-check').click()
  await expect(why.getByTestId('role-why-answer')).toHaveText(`Wren ${stamp} can’t do this: Posts: Publish. Their role, Posts only ${stamp}, doesn’t include it. Add it to the role, or give them another role.`)

  await why.getByTestId('role-why-action').click()
  await page.getByPlaceholder('Search…').last().fill('Settings: Edit')
  await page.getByRole('option', { name: 'Settings: Edit' }).first().click()
  await why.getByTestId('role-why-check').click()
  await expect(why.getByTestId('role-why-answer')).toHaveText(`Wren ${stamp} can’t do this: Settings: Edit. It stays with admins, whatever a role holds.`)
})
