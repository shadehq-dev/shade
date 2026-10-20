import { expect, test } from '../test'
import { toasts } from '../helpers'
import { blocksOf } from '../content'

test('reviews a change an AI client made over MCP, and reverts it', async ({ page }) => {
  const stamp = Date.now()
  // A page, an AI user and its MCP token: what an AI client gets from an admin.
  const created = await page.request.post('/api/pages', {
    data: { title: `AI review ${stamp}`, slug: `ai-review-${stamp}`, content: [{ id: 'gap', type: 'spacer', variant: 'space', props: { size: 'md' } }] }
  })
  const { id: pageId } = await created.json() as { id: string }
  const ai = await (await page.request.post('/api/users', { data: { email: `bot-${stamp}@shade.test`, name: 'Schrijfbot', role: 'ai' } })).json() as { id: string }
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Bot ${stamp}`, scope: 'mcp', userId: ai.id } })).json() as { raw: string }

  // The AI changes the spacer through MCP: a new draft version, nothing published.
  const call = await page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_block_props', arguments: { pageId, blockId: 'gap', props: { size: 'xl' } } } }
  })
  expect(call.ok()).toBe(true)
  expect(await call.text()).not.toContain('"isError":true')

  await page.goto('/ai-changes')
  const row = page.getByRole('row', { name: new RegExp(`AI review ${stamp}`) })
  await expect(row).toContainText('Schrijfbot')
  await expect(row).toContainText('Awaiting review')

  await row.getByRole('button', { name: `Actions for AI review ${stamp}` }).click()
  await page.getByRole('menuitem', { name: 'View changes' }).click()
  await expect(page.getByTestId('ai-diff')).toContainText('Changed')
  await expect(page.getByTestId('ai-diff')).toContainText('Spacer')
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: `Actions for AI review ${stamp}` }).click()
  await page.getByRole('menuitem', { name: 'Revert' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revert' }).click()
  await expect(toasts(page).getByText('Reverted', { exact: true })).toBeVisible()
  await expect(row).toHaveCount(0)
  const draft = await (await page.request.get(`/api/pages/${pageId}`)).json() as { draft: { content: { props: { size: string } }[] } }
  expect(blocksOf(draft.draft.content)[0]!.props.size).toBe('md')
})
