import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Importing entries into one collection (decision 0005 point 15): a CSV file chosen on the posts' list is checked row by
 * row first (a new draft, an update of which post, or what is wrong), then imported with the rows with errors skipped;
 * the result screen follows the worker to the end and offers the rows that were not imported as CSV. The posts are the
 * entry-probe fixture's (decision 0013). Both screens meet WCAG 2.1 AA (decision 0016).
 */

const POSTS = '/api/collections/entry-probe-posts'

test('checks a CSV file row by row, imports it as drafts and shows the result', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post(POSTS, { data: { data: { title: `Bestaand ${stamp}`, slug: `bestaand-${stamp}` } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto('/collections/entry-probe-posts')
  await page.getByTestId('entry-import-open').click()
  const dialog = page.getByRole('dialog', { name: 'Import Posts' })
  await expect(dialog).toBeVisible()
  const csv = [
    'title,slug,colour',
    `Nieuw ${stamp},nieuw-${stamp},blauw`,
    `Bijgewerkt ${stamp},bestaand-${stamp},`,
    `Fout ${stamp},niet een slug,`
  ].join('\r\n')
  await dialog.getByTestId('entry-import-file').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from(`\uFEFF${csv}\r\n`) })
  await dialog.getByRole('button', { name: 'Check the file' }).click()

  // The dry run: one new draft, one update of the post with that slug, one error; the unknown column is named.
  await expect(dialog.getByTestId('entry-import-summary')).toHaveText('New drafts: 1. Updates: 1. Rows with errors: 1.')
  await expect(dialog.getByTestId('entry-import-ignored')).toContainText('colour (no such field)')
  const rows = dialog.getByTestId('entry-import-rows').getByRole('row')
  await expect(rows.filter({ hasText: `Nieuw ${stamp}` })).toContainText('New draft')
  await expect(rows.filter({ hasText: `Updates Bestaand ${stamp}` })).toContainText('Update')
  await expect(rows.filter({ has: page.getByRole('rowheader', { name: '4' }) })).toContainText('slug:')
  await expectAccessible(page)
  // Nothing was written yet, and rows with errors stop the import until they are skipped.
  expect((await (await page.request.get(`${POSTS}/${id}`)).json() as { data: { title: string } }).data.title).toBe(`Bestaand ${stamp}`)
  const start = dialog.getByTestId('entry-import-start')
  await expect(start).toBeDisabled()
  await dialog.getByLabel('Skip the rows with errors').check()
  await start.click()

  // The result screen follows the import to the end.
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts\/imports\/[0-9a-f-]+$/)
  const result = page.getByTestId('entry-import-result')
  await expect(result.getByTestId('entry-import-status')).toHaveText('Done', { timeout: 30_000 })
  await expect(result.getByTestId('entry-import-created')).toHaveText('1')
  await expect(result.getByTestId('entry-import-updated')).toHaveText('1')
  await expect(result.getByTestId('entry-import-skipped')).toHaveText('1')
  await expect(result.getByTestId('entry-import-problems').getByRole('row').filter({ hasText: 'Skipped' })).toContainText('slug:')
  await expectAccessible(page)

  // The rows that were not imported, with why, to correct and import again.
  const download = await page.request.get(`${POSTS}/imports/${page.url().split('/').pop()}/problems.csv`)
  expect(download.ok()).toBe(true)
  expect(await download.text()).toContain(`4,Fout ${stamp},niet een slug,,"slug: `)
  await expect(result.getByTestId('entry-import-download')).toBeVisible()

  // Imported as drafts: the update is a new version of the post, published nowhere.
  const updated = await (await page.request.get(`${POSTS}/${id}`)).json() as { data: { title: string }, meta: { status: string } }
  expect(updated).toMatchObject({ data: { title: `Bijgewerkt ${stamp}` }, meta: { status: 'draft' } })
  await page.getByRole('link', { name: 'Back to Posts' }).click()
  await expect(page.getByRole('link', { name: `Nieuw ${stamp}` })).toBeVisible()
})
