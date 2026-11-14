import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * A token's recent calls (decision 0006 point 12; KA9): the API tokens screen opens them in a slideover, newest first,
 * with the route's pattern, never the path; filtered by status class. The API writes them in batches every few seconds,
 * so the screen is asked again until they are there.
 */
test('lists a token\'s recent calls by route and status, filtered by status class', async ({ page }) => {
  const name = `Calls ${Date.now()}`
  const made = await page.request.post('/api/tokens', { data: { name, kind: 'read' } })
  expect(made.ok()).toBe(true)
  const { raw } = await made.json() as { raw: string }
  const headers = { authorization: `Bearer ${raw}` }
  expect((await page.request.get('/api/v1/content/site', { headers })).status()).toBe(200)
  expect((await page.request.get('/api/v1/content/collections/no-such-collection/no-such-entry', { headers })).status()).toBe(404)

  await page.goto('/tokens')
  const panel = page.getByRole('dialog')
  // The calls' rows: those with cells (the header has column headers, the loading bar a row of its own).
  const rows = panel.getByRole('row').filter({ has: page.getByRole('cell') })
  // The calls are written within a few seconds: open the view until both are listed.
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await page.getByRole('button', { name: `Recent calls: ${name}` }).click()
    await expect(rows).toHaveCount(2, { timeout: 1_000 })
  }).toPass({ timeout: 20_000 })

  await expect(panel.getByRole('heading', { name: `Recent calls: ${name}` })).toBeVisible()
  // Newest first; the route's pattern, never the path that was called.
  await expect(rows.nth(0)).toContainText('/api/v1/content/collections/:slug/:idOrSlug')
  await expect(rows.nth(0)).toContainText('404')
  await expect(rows.nth(1)).toContainText('/api/v1/content/site')
  await expect(rows.nth(1)).toContainText('200')
  await expect(panel).not.toContainText('no-such-entry')
  await expectAccessible(page)

  await panel.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Refused (4xx)' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.nth(0)).toContainText('404')
  await panel.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Failed (5xx)' }).click()
  await expect(panel.getByText('No calls yet')).toBeVisible()
})
