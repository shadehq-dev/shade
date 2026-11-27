import { expect, test } from '../test.ts'
import { createTeamMember, toasts } from '../helpers.ts'
import { headingOf, headingTree } from '../content.ts'

test('looks at a change an AI client made over MCP, and reverts it', async ({ page }) => {
  const stamp = Date.now()
  // A page (the entry-probe fixture's, decision 0012), an AI user and its MCP token: what an AI client gets from an admin.
  const created = await page.request.post('/api/collections/entry-probe-pages', {
    data: { data: { title: `AI review ${stamp}`, slug: `ai-review-${stamp}`, content: headingTree('Welkom') } }
  })
  const { id: pageId, meta } = await created.json() as { id: string, meta: { latestVersionId: string } }
  const ai = await createTeamMember(page.request, { email: `bot-${stamp}@shade.test`, name: 'Schrijfbot', role: 'ai' })
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Bot ${stamp}`, kind: 'mcp', teamMemberId: ai.id } })).json() as { raw: string }

  // The AI changes the heading through MCP: a new draft version, nothing published.
  const call = await page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_draft_entry', arguments: { collection: 'entry-probe-pages', id: pageId, data: { title: `AI review ${stamp}`, slug: `ai-review-${stamp}`, content: headingTree('Hallo') }, baseVersionId: meta.latestVersionId } } }
  })
  expect(call.ok()).toBe(true)
  expect(await call.text()).not.toContain('"isError":true')

  // What waits: the sidebar's one Inbox row counts it, the Inbox lists it under AI changes, and it opens the review.
  await page.goto('/')
  const inbox = page.getByTestId('work-nav').getByRole('link', { name: /^Inbox/ })
  await expect(inbox).toContainText(/\d/)
  await inbox.click()
  await expect(page).toHaveURL(/\/inbox$/)
  await page.getByTestId('inbox-filters').getByRole('button', { name: /AI changes/ }).click()
  await expect(page).toHaveURL(/\/inbox\?source=core(%3A|:)ai-changes$/)
  await expect(page.getByTestId('inbox-see-all')).toHaveAttribute('href', '/ai-changes')
  const item = page.getByTestId('inbox-list').getByRole('link', { name: new RegExp(`AI review ${stamp}`) })
  await expect(item).toContainText('Schrijfbot')
  await item.click()
  await expect(page).toHaveURL(/\/ai-changes$/)

  const row = page.getByRole('row', { name: new RegExp(`AI review ${stamp}`) })
  await expect(row).toContainText('Schrijfbot')
  await expect(row).toContainText('Awaiting review')

  await row.getByRole('button', { name: `Actions for AI review ${stamp}` }).click()
  await page.getByRole('menuitem', { name: 'View changes' }).click()
  await expect(page.getByTestId('ai-diff')).toContainText('Changed')
  // The fixture's content check describes no changes: the content changed as a whole.
  await expect(page.getByTestId('ai-diff')).toContainText('Content')
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: `Actions for AI review ${stamp}` }).click()
  await page.getByRole('menuitem', { name: 'Revert' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revert' }).click()
  await expect(toasts(page).getByText('Reverted', { exact: true })).toBeVisible()
  await expect(row).toHaveCount(0)
  const draft = await (await page.request.get(`/api/collections/entry-probe-pages/${pageId}`)).json() as { data: { content: unknown } }
  expect(headingOf(draft.data.content)).toBe('Welkom')
})

test('offers no revert for an AI change a person edited after it', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post('/api/collections/entry-probe-pages', {
    data: { data: { title: `AI superseded ${stamp}`, slug: `ai-superseded-${stamp}`, content: headingTree('Welkom') } }
  })
  const { id: pageId, meta } = await created.json() as { id: string, meta: { latestVersionId: string } }
  const ai = await createTeamMember(page.request, { email: `bot-s-${stamp}@shade.test`, name: 'Schrijfbot', role: 'ai' })
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Bot ${stamp}`, kind: 'mcp', teamMemberId: ai.id } })).json() as { raw: string }
  const call = await page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_draft_entry', arguments: { collection: 'entry-probe-pages', id: pageId, data: { title: `AI superseded ${stamp}`, slug: `ai-superseded-${stamp}`, content: headingTree('Hallo') }, baseVersionId: meta.latestVersionId } } }
  })
  expect(await call.text()).not.toContain('"isError":true')
  const aiVersion = (await (await page.request.get(`/api/collections/entry-probe-pages/${pageId}`)).json() as { meta: { latestVersionId: string } }).meta.latestVersionId
  // A person edits the page after the AI.
  const saved = await page.request.put(`/api/collections/entry-probe-pages/${pageId}`, {
    data: { data: { title: `AI superseded ${stamp}`, slug: `ai-superseded-${stamp}`, content: headingTree('Van een mens') }, baseVersionId: aiVersion }
  })
  expect(saved.ok()).toBe(true)

  await page.goto('/ai-changes')
  await page.getByRole('switch', { name: 'Awaiting review only' }).click()
  const row = page.getByRole('row', { name: new RegExp(`AI superseded ${stamp}`) })
  await expect(row).toContainText('Superseded')
  await row.getByRole('button', { name: `Actions for AI superseded ${stamp}` }).click()
  await expect(page.getByRole('menuitem', { name: 'Revert' })).toBeDisabled()

  // The API refuses it too, and the person's edit stays.
  const reverted = await page.request.post(`/api/ai-changes/${aiVersion}/revert?collection=entry-probe-pages`)
  expect(reverted.status()).toBe(409)
  const draft = await (await page.request.get(`/api/collections/entry-probe-pages/${pageId}`)).json() as { data: { content: unknown } }
  expect(headingOf(draft.data.content)).toBe('Van een mens')
})

test('publishes a change an AI client made, as the person who approves it', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post('/api/collections/entry-probe-pages', {
    data: { data: { title: `AI publish ${stamp}`, slug: `ai-publish-${stamp}`, content: headingTree('Welkom') } }
  })
  const { id: pageId, meta } = await created.json() as { id: string, meta: { latestVersionId: string } }
  const ai = await createTeamMember(page.request, { email: `bot-p-${stamp}@shade.test`, name: 'Schrijfbot', role: 'ai' })
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Bot ${stamp}`, kind: 'mcp', teamMemberId: ai.id } })).json() as { raw: string }
  const call = await page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_draft_entry', arguments: { collection: 'entry-probe-pages', id: pageId, data: { title: `AI publish ${stamp}`, slug: `ai-publish-${stamp}`, content: headingTree('Hallo') }, baseVersionId: meta.latestVersionId } } }
  })
  expect(await call.text()).not.toContain('"isError":true')

  await page.goto('/ai-changes')
  const row = page.getByRole('row', { name: new RegExp(`AI publish ${stamp}`) })
  await row.getByRole('button', { name: `Actions for AI publish ${stamp}` }).click()
  await page.getByRole('menuitem', { name: 'Publish' }).click()
  await expect(toasts(page).getByText(`AI publish ${stamp} is published`)).toBeVisible()
  await expect(row).toHaveCount(0)
  const live = await (await page.request.get(`/api/collections/entry-probe-pages/${pageId}`)).json() as { meta: { status: string, publishedVersionId: string | null } }
  expect(live.meta.status).toBe('published')
})
