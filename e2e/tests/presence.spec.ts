import { expect, test } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'

/*
 * Who else has an entry open (decision 0010 point 24): two team members, each in a browser of their own, on the same
 * post of the entry-probe fixture. Each sees the other in the editor's header, and one sees the other's save at once.
 */

test('shows who else has the entry open, and their save as soon as it is made', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `anna-presence-${stamp}@voorbeeld.test`
  const password = `presence-test-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Anna Aanwezig', role: 'editor', password })
  const post = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Samen ${stamp}`, slug: `samen-${stamp}` } } })).json() as { id: string }

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.71' } })
  const anna = await context.newPage()
  await signIn(anna, email, password)

  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(`Samen ${stamp}`)
  await anna.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(anna.getByRole('textbox', { name: /^Title/ })).toHaveValue(`Samen ${stamp}`)

  // Each sees the other, never themselves.
  await expect(page.getByRole('img', { name: 'Also open: Anna Aanwezig' })).toBeVisible()
  await expect(anna.getByRole('img', { name: 'Also open: Test Admin' })).toBeVisible()

  // Anna saves: the admin hears it at once, before a save of theirs would be refused.
  await anna.getByRole('textbox', { name: /^Title/ }).fill(`Annas titel ${stamp}`)
  await anna.getByRole('button', { name: 'Save draft' }).click()
  await expect(anna.getByText('Draft saved').first()).toBeVisible()
  const notice = page.getByTestId('entry-saved-elsewhere')
  await expect(notice).toContainText('Anna Aanwezig saved a newer version')
  // Anna's own save is no news to her.
  await expect(anna.getByTestId('entry-saved-elsewhere')).toHaveCount(0)
  await notice.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(`Annas titel ${stamp}`)
  await expect(notice).toHaveCount(0)

  // Anna closes it: gone from the admin's header.
  await anna.goto('/')
  await expect(page.getByTestId('entry-presence')).toHaveCount(0)
  await context.close()
})
