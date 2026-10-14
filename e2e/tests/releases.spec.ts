import { expect, test } from '@playwright/test'

/*
 * Releases (decision 0038): two pages and a post are added to one release from their editors, and go live together
 * with Publish now on the release's screen.
 */
test('pages and an entry added to a release go live together', async ({ page }) => {
  const stamp = Date.now()
  const name = `Spring campaign ${stamp}`
  const create = async (title: string) => (await (await page.request.post('/api/pages', { data: { title, slug: `${title.toLowerCase().replaceAll(' ', '-')}-${stamp}` } })).json() as { id: string }).id
  const sale = await create('Spring sale')
  const lookbook = await create('Lookbook')
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title: `Spring news ${stamp}`, slug: `spring-news-${stamp}`, date: '2026-12-01' } } })).json() as { id: string }

  // The first page starts a new release from the Inspector's Page tab.
  await page.goto(`/pages/${sale}`)
  await page.getByRole('tab', { name: 'Page' }).click()
  await page.getByTestId('release-add').click()
  let dialog = page.getByRole('dialog', { name: 'Add to release' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByRole('button', { name: 'Add to release' }).click()
  await expect(page.getByTestId('release-add')).toHaveText(`In release: ${name}`)

  // The second page joins it.
  await page.goto(`/pages/${lookbook}`)
  await page.getByRole('tab', { name: 'Page' }).click()
  await page.getByTestId('release-add').click()
  dialog = page.getByRole('dialog', { name: 'Add to release' })
  await dialog.getByRole('combobox', { name: 'Release' }).click()
  await page.getByRole('option', { name, exact: true }).click()
  await dialog.getByRole('button', { name: 'Add to release' }).click()
  await expect(page.getByTestId('release-add')).toHaveText(`In release: ${name}`)

  // And a post, from the entry editor's bar.
  await page.goto(`/collections/posts/${post.id}`)
  await page.getByTestId('release-add').click()
  dialog = page.getByRole('dialog', { name: 'Add to release' })
  await dialog.getByRole('combobox', { name: 'Release' }).click()
  await page.getByRole('option', { name, exact: true }).click()
  await dialog.getByRole('button', { name: 'Add to release' }).click()
  await expect(page.getByTestId('release-add')).toHaveAccessibleName(`In release: ${name}`)

  // The release, from the sidebar.
  await page.goto('/releases')
  await page.getByRole('link', { name, exact: true }).click()
  const items = page.getByTestId('release-items')
  await expect(items.getByRole('listitem')).toHaveCount(3)
  await expect(items.getByRole('link', { name: 'Spring sale' })).toBeVisible()
  await page.getByRole('button', { name: 'Publish now' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click()
  await expect(page.getByText(/^Published by /)).toBeVisible()

  for (const id of [sale, lookbook]) {
    expect((await (await page.request.get(`/api/pages/${id}`)).json() as { status: string }).status).toBe('published')
  }
  expect((await (await page.request.get(`/api/collections/posts/${post.id}`)).json() as { meta: { status: string } }).meta.status).toBe('published')
})
