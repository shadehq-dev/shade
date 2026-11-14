import { expect, test, type APIRequestContext } from '../test.ts'
import { withHiddenEnglish } from '../helpers.ts'

/*
 * Per-field translation state (decision 0005 point 7.1): a page's Dutch title changes after its English title was saved.
 * The list shows an English badge on the page; the editor in English says the title is out of date, with the new Dutch
 * text and Mark as done. Saving the English title changed clears it too. The pages are the entry-probe fixture's
 * (decision 0013).
 */

interface Page {
  id: string
  data: Record<string, unknown>
  meta: { latestVersionId: string | null, outdated?: string[], outdatedLanguages?: string[] }
}

const PAGES = '/api/collections/entry-probe-pages'

/** Saves the page's Dutch title as `title`. */
async function saveDutchTitle(request: APIRequestContext, id: string, title: string) {
  const current = await (await request.get(`${PAGES}/${id}`)).json() as Page
  const saved = await request.put(`${PAGES}/${id}`, { data: { data: { ...current.data, title }, baseVersionId: current.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)
}

test('a changed Dutch title leaves the English one out of date until it is marked as done or translated again', async ({ page }) => {
  await withHiddenEnglish(page.request)
  const stamp = Date.now()
  const created = await (await page.request.post(PAGES, { data: { data: { title: `Over ons ${stamp}`, slug: `over-ons-${stamp}` } } })).json() as Page
  const english = await page.request.put(`${PAGES}/${created.id}`, { data: { data: { title: `About us ${stamp}` }, baseVersionId: created.meta.latestVersionId, locale: 'en' } })
  expect(english.ok()).toBe(true)
  await saveDutchTitle(page.request, created.id, `Wie wij zijn ${stamp}`)

  // The list: an English badge on the page, which opens it in English.
  await page.goto('/collections/entry-probe-pages')
  const row = page.getByRole('row').filter({ hasText: `Wie wij zijn ${stamp}` })
  const badge = row.getByRole('link', { name: 'Out of date in English' })
  await expect(badge).toBeVisible()
  await badge.click()
  await expect(page).toHaveURL(/language=en/)

  // The editor: the title is out of date, with the new Dutch text; the slug did not change.
  await expect(page.getByTestId('entry-outdated')).toContainText('1 text is out of date in English')
  const outdated = page.getByTestId('field-outdated')
  await expect(outdated).toHaveCount(1)
  await expect(outdated).toContainText(`New Dutch text: Wie wij zijn ${stamp}`)
  await expect(page.getByRole('textbox', { name: 'Title*', exact: true })).toHaveValue(`About us ${stamp}`)

  await outdated.getByRole('button', { name: 'Mark as done' }).click()
  await expect(outdated).toHaveCount(0)
  await expect(page.getByTestId('entry-outdated')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('field-outdated')).toHaveCount(0)

  // Changed again in Dutch: translating the title again and saving clears it as well.
  await saveDutchTitle(page.request, created.id, `Ons team ${stamp}`)
  await page.reload()
  await expect(page.getByTestId('field-outdated')).toContainText(`Ons team ${stamp}`)
  await page.getByRole('textbox', { name: 'Title*', exact: true }).fill(`Our team ${stamp}`)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()
  await expect(page.getByTestId('field-outdated')).toHaveCount(0)
  const read = await (await page.request.get(`${PAGES}/${created.id}`, { params: { locale: 'en' } })).json() as Page
  expect(read.meta.outdated).toEqual([])
})
