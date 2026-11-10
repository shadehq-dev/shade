import { expect, test } from '../test.ts'

// The entry-probe fixture's pages and cards (decision 0013: the built-in collections are forms only).
const PAGES = '/api/collections/entry-probe-pages'
const CARDS = '/api/collections/entry-probe-cards'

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

// A json field's changes, as the plugin checking it describes them (decision 0005): the fixture's cards.
test('compares an older version with the newest one as the check of a json field describes it', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post(CARDS, { data: { data: { title: `History card ${stamp}`, card: { label: 'Welkom', size: 1 } } } })
  const entry = await created.json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string } }
  const saved = await page.request.put(`${CARDS}/${entry.id}`, { data: { data: { ...entry.data, card: { label: 'Hallo', size: 2 } }, baseVersionId: entry.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)

  await page.goto(`/collections/entry-probe-cards/${entry.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const versions = page.getByTestId('version')
  await expect(versions).toHaveCount(2)
  // The newest version has nothing to compare with, and outlines what its card holds.
  await versions.first().getByRole('button').first().click()
  await expect(versions.first().getByTestId('version-changes')).toHaveCount(0)
  await expect(versions.first()).toContainText('Hallo')
  await versions.nth(1).getByRole('button').first().click()
  const changes = versions.nth(1).getByTestId('version-changes')
  await expect(changes).toContainText('Changed')
  await expect(changes).toContainText('Card')
  await expect(changes).toContainText('“Hallo” · label, size')
})
