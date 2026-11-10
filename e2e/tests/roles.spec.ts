import { expect, test } from '../test.ts'

/*
 * Custom roles (decision 0006): an admin creates "Blog editor" with only the posts' actions on the Roles screen and
 * gives it to an editor; that editor sees and may do only that. The posts and pages are the entry-probe fixture's
 * (decision 0013).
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
  const created = await page.request.post('/api/team', { data: { email, name: 'Bea Blog', role: 'editor', password, customRole: `blog-editor-${stamp}` } })
  expect(created.ok()).toBe(true)
  await page.goto('/team?role=editor')
  await expect(page.getByText(`Blog editor ${stamp}`).first()).toBeVisible()

  // Bea signs in: posts yes, pages no. From an address of her own, so the suite's sign-ins from one address stay
  // under the sign-in rate limit (ten per address in fifteen minutes).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.36' } })
  const bea = await context.newPage()
  await bea.goto('/login')
  await bea.getByLabel('Email').fill(email)
  await bea.getByLabel('Password').fill(password)
  await bea.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(bea).not.toHaveURL(/\/login/)
  const sidebar = bea.getByRole('navigation').first()
  await expect(sidebar.getByRole('link', { name: 'Posts' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Pages' })).toHaveCount(0)
  expect((await bea.request.get('/api/collections/entry-probe-posts')).status()).toBe(200)
  expect((await bea.request.get('/api/collections/entry-probe-pages')).status()).toBe(403)
  expect((await bea.request.post('/api/collections/entry-probe-posts', { data: { data: { title: 'By Bea', slug: `by-bea-${stamp}`, date: '2026-12-01' } } })).status()).toBe(201)
  await context.close()
})
