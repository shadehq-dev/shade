import { expect, test } from '../test.ts'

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
