import { expect, test } from '../test'

// The entry-probe fixture's pages (decision 0013: the built-in collections are forms only): fields and blocks.
const PAGES = '/api/collections/entry-probe-pages'

test('compares an older version of an entry with the newest one, field by field', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post(PAGES, { data: { data: { title: `History ${stamp}`, slug: `history-${stamp}` } } })
  const entry = await created.json() as { id: string, meta: { latestVersionId: string } }
  const saved = await page.request.put(`${PAGES}/${entry.id}`, {
    data: { data: { title: `History ${stamp}`, slug: `history-${stamp}`, seo: { title: 'Nieuwe SEO-titel' } }, baseVersionId: entry.meta.latestVersionId }
  })
  expect(saved.ok()).toBe(true)

  await page.goto(`/collections/entry-probe-pages/${entry.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const versions = page.getByTestId('version')
  await expect(versions).toHaveCount(2)
  await versions.nth(1).getByRole('button').first().click()
  const changes = versions.nth(1).getByTestId('version-changes')
  await expect(changes).toContainText('Changes since this version')
  await expect(changes).toContainText('SEO › SEO title')
})

test('compares an older version with the newest one block by block, in a blocks field', async ({ page }) => {
  const stamp = Date.now()
  const spacer = (size: string) => [{ id: 'gap', type: 'spacer', variant: 'space', props: { size } }]
  const created = await page.request.post(PAGES, { data: { data: { title: `History page ${stamp}`, slug: `history-page-${stamp}`, content: spacer('md') } } })
  const entry = await created.json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string } }
  const saved = await page.request.put(`${PAGES}/${entry.id}`, { data: { data: { ...entry.data, content: spacer('xl') }, baseVersionId: entry.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)

  await page.goto(`/collections/entry-probe-pages/${entry.id}`)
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
