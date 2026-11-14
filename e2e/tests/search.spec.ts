import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Full-text search (decision 0005 point 12): the admin's lists search the index, with word endings and ranking, drafts included;
 * the content API's search finds published entries only. The index follows a change within seconds (a job on the queue).
 */
test('searches a collection\'s list by word and finds a draft, and the site\'s search finds only what is published', async ({ page }) => {
  const stamp = Date.now()
  const word = `fietsenmaker${stamp}`
  const create = async (title: string) => (await (await page.request.post('/api/collections/forms', { data: { data: {
    title,
    fields: [{ label: 'Naam', type: 'text', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string })
  const draft = await create(`Concept ${word}`)
  const live = await create(`Live ${word}`)
  expect((await page.request.post(`/api/collections/forms/${live.id}/publish`, { data: {} })).ok()).toBe(true)

  // The list: both, drafts included (the index is filled by a job, so poll).
  await expect.poll(async () => (await (await page.request.get(`/api/collections/forms?search=${word}`)).json() as { total: number }).total).toBe(2)
  await page.goto('/collections/forms')
  await page.getByPlaceholder('Search…').fill(word)
  await expect(page.getByText(`Concept ${word}`)).toBeVisible()
  await expect(page.getByText(`Live ${word}`)).toBeVisible()

  // The site's search, with a read token: the published form only, with the match marked as a range.
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Search ${stamp}`, kind: 'read' } })).json() as { raw: string }
  const search = async (q: string) => (await page.request.get(`/api/v1/content/search?q=${encodeURIComponent(q)}`, { headers: { authorization: `Bearer ${raw}` } }))
  await expect.poll(async () => ((await (await search(word)).json()) as { items: unknown[] }).items.length).toBe(1)
  const found = await (await search(word)).json() as { items: { id: string, title: string, highlights: { text: string, ranges: number[][] }[] }[] }
  expect(found.items[0]).toMatchObject({ id: live.id, title: `Live ${word}` })
  expect(found.items[0]!.highlights[0]!.ranges.length).toBeGreaterThan(0)
  expect(found.items.map(item => item.id)).not.toContain(draft.id)

  // Too long a query is refused, and so is a request without a token.
  expect((await search('x'.repeat(201))).status()).toBe(422)
  expect((await page.request.get(`/api/v1/content/search?q=${word}`, { headers: { authorization: 'Bearer nope' } })).status()).toBe(401)
})

/*
 * Building the index again from Settings (decision 0005 point 12.4): an admin's button queues a build of every collection,
 * the card says "Rebuilding…" with how many entries it indexed, and says so when it is done. Audited.
 */
test('rebuilds the search index from Settings, showing its progress until it is done', async ({ page }) => {
  await page.goto('/settings#search-index')
  const card = page.getByTestId('search-rebuild')
  await expect(card).toContainText('Search index')
  await expectAccessible(page)
  await card.getByRole('button', { name: 'Rebuild the search index' }).click()
  await expect(card.getByRole('status')).toContainText(/Rebuilding… (No entries indexed yet|1 entry indexed|\d+ entries indexed)\./)
  await expect(page.getByText('The search index is rebuilt').first()).toBeVisible({ timeout: 30_000 })
  await expect(card.getByRole('status')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Rebuild the search index' })).toBeEnabled()
  const audit = await (await page.request.get('/api/audit?action=search.rebuild')).json() as { items: { action: string, summary: string }[] }
  expect(audit.items[0]).toMatchObject({ action: 'search.rebuild', summary: 'Rebuilt the search index' })
  // Off with the feature: the card goes, its routes answer 404.
  try {
    expect((await page.request.put('/api/settings/features/search', { data: { enabled: false } })).ok()).toBe(true)
    expect((await page.request.post('/api/search/rebuild')).status()).toBe(404)
    await page.goto('/settings')
    await expect(page.getByTestId('feature-switches')).toBeVisible()
    await expect(page.getByTestId('search-rebuild')).toHaveCount(0)
  } finally {
    await page.request.put('/api/settings/features/search', { data: { enabled: true } })
  }
})
