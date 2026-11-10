import { expect, test } from '../test.ts'

test('an admin reads the audit log: search, filter and details', async ({ page }) => {
  // Something to find: a post made through the API (the entry-probe fixture's, decision 0013).
  const from = `Oud ${Date.now()}`
  expect((await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: from, slug: from.toLowerCase().replace(' ', '-') } } })).ok()).toBe(true)

  await page.goto('/audit')
  await expect(page.getByRole('heading', { name: 'Audit log' }).first()).toBeVisible()
  await expect(page.getByRole('row').nth(1)).toBeVisible()

  await page.getByRole('textbox', { name: 'Search the summaries' }).fill(from)
  const row = page.getByRole('row').filter({ hasText: from })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Test Admin')
  await row.getByRole('button', { name: 'Details' }).click()
  const details = page.getByRole('dialog')
  await expect(details).toContainText('collections.entry-probe-posts.create')
  await page.keyboard.press('Escape')

  // Through: only what the system did.
  await page.getByRole('textbox', { name: 'Search the summaries' }).fill('')
  await page.getByRole('combobox', { name: 'Through' }).click()
  await page.getByRole('option', { name: 'System' }).click()
  await expect(page.getByRole('row').filter({ hasText: from })).toHaveCount(0)
})

test('filters the audit log by person, action and day', async ({ page }) => {
  const from = `Filter ${Date.now()}`
  expect((await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: from, slug: from.toLowerCase().replace(' ', '-') } } })).ok()).toBe(true)
  await page.goto('/audit')
  const row = page.getByRole('row').filter({ hasText: from })
  await expect(page.getByText('Summaries are recorded in English.')).toBeVisible()

  // The action: only what was recorded so far is offered.
  await page.getByRole('button', { name: 'Action' }).click()
  await page.getByRole('option', { name: 'collections.entry-probe-posts.create', exact: true }).click()
  await expect(row).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: 'Signed in' })).toHaveCount(0)

  // The person who made it.
  await page.getByRole('combobox', { name: 'Person' }).click()
  await page.getByRole('option', { name: 'Test Admin' }).click()
  await expect(row).toHaveCount(1)

  // Days: today finds it, a day long ago does not.
  const today = new Date().toISOString().slice(0, 10)
  await page.getByLabel('From').fill(today)
  await expect(row).toHaveCount(1)
  await page.getByLabel('Up to and including').fill('2020-01-01')
  await expect(row).toHaveCount(0)

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(row).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0)
})
