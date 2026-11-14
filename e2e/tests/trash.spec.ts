import { readFileSync } from 'node:fs'
import { expect, test } from '../test.ts'
import { toasts } from '../helpers.ts'

/*
 * The trash (decision 0005 point 14): deleting an entry or a media item moves it to the Trash under Content, with Undo
 * in the toast right after; the Trash lists both, by type, and restores, deletes forever and empties.
 */

const POSTS = '/api/collections/entry-probe-posts'

test('moves a deleted post to the trash, with Undo, and restores or deletes it forever from the Trash', async ({ page }) => {
  const stamp = Date.now()
  const title = `Weggegooid ${stamp}`
  const created = await page.request.post(POSTS, { data: { data: { title, slug: `weggegooid-${stamp}` } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  // Deleted from its editor, at once (nothing is lost): Undo in the toast puts it back and opens it again.
  await page.goto(`/collections/entry-probe-posts/${id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts$/)
  await toasts(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page).toHaveURL(new RegExp(`/collections/entry-probe-posts/${id}$`))
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(title)

  // Deleted again, it waits in the Trash, among the entries.
  expect((await page.request.delete(`${POSTS}/${id}`)).status()).toBe(204)
  expect((await page.request.get(`${POSTS}/${id}`)).status()).toBe(404)
  await page.goto('/trash')
  await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Entries' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('button', { name: 'Remove the filter: Type: Entries' })).toBeVisible()
  const row = page.getByTestId('trash').getByRole('row').filter({ hasText: title })
  await expect(row).toContainText('Post')
  await row.getByRole('button', { name: `Actions for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Restore' }).click()
  await expect(toasts(page).getByText(`Restored "${title}"`).first()).toBeVisible()
  await expect(row).toHaveCount(0)
  expect(await (await page.request.get(`${POSTS}/${id}`)).json()).toMatchObject({ meta: { status: 'draft' } })

  // Deleted forever, after a confirm: gone for good.
  expect((await page.request.delete(`${POSTS}/${id}`)).status()).toBe(204)
  await page.reload()
  await row.getByRole('button', { name: `Actions for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Delete forever' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete forever' }).click()
  await expect(toasts(page).getByText(`Deleted "${title}" forever`).first()).toBeVisible()
  await expect(row).toHaveCount(0)
  expect((await page.request.post(`/api/trash/entries/entry-probe-posts/${id}/restore`)).status()).toBe(404)
})

test('moves a deleted media item to the trash, with Undo, and empties the trash', async ({ page }) => {
  const name = `trash-${Date.now()}.png`
  const [item] = await (await page.request.post('/api/media', {
    multipart: { file: { name, mimeType: 'image/png', buffer: readFileSync('fixtures/sky.png') } }
  })).json() as { id: string }[]

  // Deleted from its details: the toast's Undo puts it back in the library.
  await page.goto('/media')
  await page.getByRole('button', { name: `No alt ${name}` }).click()
  const detail = page.getByRole('dialog', { name })
  await detail.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('button', { name: `No alt ${name}` })).toHaveCount(0)
  await toasts(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: `No alt ${name}` })).toBeVisible()

  // Deleted again, it is in the Trash among the media; emptying deletes it forever.
  expect((await page.request.delete(`/api/media/${item!.id}`)).status()).toBe(204)
  await page.goto('/trash')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Media' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  const row = page.getByTestId('trash').getByRole('row').filter({ hasText: name })
  await expect(row).toBeVisible()
  await page.getByRole('button', { name: 'Empty trash' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Empty trash' }).click()
  await expect(toasts(page).getByText(/Deleted \d+ items? forever/).first()).toBeVisible()
  await expect(row).toHaveCount(0)
  expect((await page.request.post(`/api/trash/media/${item!.id}/restore`)).status()).toBe(404)
  // The chip takes the filter off.
  await page.getByRole('button', { name: 'Remove the filter: Type: Media' }).click()
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeVisible()
})
