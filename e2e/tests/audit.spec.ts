import { expect, test } from '@playwright/test'

test('an admin reads the audit log: search, filter and details', async ({ page }) => {
  // Something to find: a redirect made through the API.
  const from = `/oud-${Date.now()}`
  expect((await page.request.post('/api/redirects', { data: { from, to: '/nieuw', status: 301 } })).ok()).toBe(true)

  await page.goto('/audit')
  await expect(page.getByRole('heading', { name: 'Audit log' }).first()).toBeVisible()
  await expect(page.getByRole('row').nth(1)).toBeVisible()

  await page.getByRole('textbox', { name: 'Search the summaries' }).fill(from)
  const row = page.getByRole('row').filter({ hasText: from })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Test Admin')
  await row.getByRole('button', { name: 'Details' }).click()
  const details = page.getByRole('dialog')
  await expect(details).toContainText('redirects.')
  await page.keyboard.press('Escape')

  // Through: only what the system did.
  await page.getByRole('textbox', { name: 'Search the summaries' }).fill('')
  await page.getByRole('combobox', { name: 'Through' }).click()
  await page.getByRole('option', { name: 'System' }).click()
  await expect(page.getByRole('row').filter({ hasText: from })).toHaveCount(0)
})
