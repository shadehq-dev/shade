import { expect, test } from '@playwright/test'

test('compares an older version of an entry with the newest one, field by field', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post('/api/collections/posts', { data: { data: { title: `History ${stamp}`, slug: `history-${stamp}` } } })
  const post = await created.json() as { id: string, meta: { latestVersionId: string } }
  const saved = await page.request.put(`/api/collections/posts/${post.id}`, {
    data: { data: { title: `History ${stamp}`, slug: `history-${stamp}`, seo: { title: 'Nieuwe SEO-titel' } }, baseVersionId: post.meta.latestVersionId }
  })
  expect(saved.ok()).toBe(true)

  await page.goto(`/collections/posts/${post.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const versions = page.getByTestId('version')
  await expect(versions).toHaveCount(2)
  await versions.nth(1).getByRole('button').first().click()
  const changes = versions.nth(1).getByTestId('version-changes')
  await expect(changes).toContainText('Changes since this version')
  await expect(changes).toContainText('SEO › SEO title')
})

test('compares an older version of a page with the newest one, block by block', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post('/api/pages', {
    data: { title: `History page ${stamp}`, slug: `history-page-${stamp}`, content: [{ id: 'gap', type: 'spacer', variant: 'space', props: { size: 'md' } }] }
  })
  const { id } = await created.json() as { id: string }
  const loaded = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { id: string } }
  const saved = await page.request.put(`/api/pages/${id}/draft`, {
    data: { content: [{ id: 'gap', type: 'spacer', variant: 'space', props: { size: 'xl' } }], baseVersionId: loaded.draft.id }
  })
  expect(saved.ok()).toBe(true)

  await page.goto(`/pages/${id}`)
  // Below 2xl (the tests run at 1280px) History is in the toolbar's menu.
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const versions = page.getByTestId('version')
  await expect(versions).toHaveCount(2)
  // The newest version has nothing to compare with.
  await versions.first().getByRole('button').first().click()
  await expect(versions.first().getByTestId('version-changes')).toHaveCount(0)
  await versions.nth(1).getByRole('button').first().click()
  const changes = versions.nth(1).getByTestId('version-changes')
  await expect(changes).toContainText('Changed')
  await expect(changes).toContainText('Spacer')
})
