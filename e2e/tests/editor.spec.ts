import { expect, test, type Page } from '../test'
import { blocksOf } from '../content'

/** A new page with no content, opened in the visual editor. */
async function newPage(page: Page, title: string): Promise<string> {
  const response = await page.request.post('/api/pages', { data: { title, slug: `editor-${Date.now()}` } })
  expect(response.ok()).toBe(true)
  const { id } = await response.json() as { id: string }
  await page.goto(`/pages/${id}`)
  return id
}

const outline = (page: Page) => page.getByTestId('outline')

test('builds a page: insert, edit, autosave, undo, reorder, nesting rules', async ({ page }) => {
  const id = await newPage(page, 'Editor test')
  await expect(page.getByText('No blocks yet', { exact: false })).toBeVisible()

  // The picker only offers what fits at the top level (a column only goes inside columns).
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await expect(picker.getByRole('button', { name: /^Column\b/ })).toHaveCount(0)
  await picker.getByPlaceholder(/Search/).fill('hero')
  await picker.getByPlaceholder(/Search/).press('Enter')

  // The new block is selected; editing it in the inspector autosaves a draft.
  const headline = page.getByRole('textbox', { name: /^Headline/ })
  await headline.fill('Welkom aan boord')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const draft = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { type: string, props: { headline: string } }[] } }
  expect(blocksOf(draft.draft.content)).toMatchObject([{ type: 'hero', props: { headline: 'Welkom aan boord' } }])

  // Typing is one undo step: undo removes the whole headline at once.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(headline).not.toHaveValue('Welkom aan boord')
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(headline).toHaveValue('Welkom aan boord')

  // A second block, moved above the first with the row menu.
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await picker.getByPlaceholder(/Search/).fill('spacer')
  await picker.getByPlaceholder(/Search/).press('Enter')
  await outline(page).getByRole('button', { name: 'Actions for Spacer' }).click()
  await page.getByRole('menuitem', { name: 'Move up' }).click()
  await expect(outline(page).locator('[data-block-type]').first()).toHaveAttribute('data-block-type', 'spacer')

  // Containers: a section takes blocks; columns get their columns from the style.
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await picker.getByPlaceholder(/Search/).fill('columns')
  await picker.getByPlaceholder(/Search/).press('Enter')
  await expect(outline(page).locator('[data-block-type="column"]')).toHaveCount(2)
  await page.getByRole('combobox', { name: 'Style' }).click()
  await page.getByRole('option', { name: '3 columns' }).click()
  await expect(outline(page).locator('[data-block-type="column"]')).toHaveCount(3)

  // Everything saved; the editor shows it again after a reload.
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  await page.reload()
  await expect(outline(page).locator('[data-block-type]').first()).toHaveAttribute('data-block-type', 'spacer')
  await expect(outline(page).locator('[data-block-type="column"]')).toHaveCount(3)
})

test('publishes, and points at the block a problem is in', async ({ page }) => {
  await newPage(page, 'Publish test')
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await picker.getByPlaceholder(/Search/).fill('hero')
  await picker.getByPlaceholder(/Search/).press('Enter')
  // An empty headline is not publishable.
  await page.getByRole('textbox', { name: /^Headline/ }).fill('')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Could not publish').first()).toBeVisible()
  await expect(page.getByRole('textbox', { name: /^Headline/ })).toBeVisible()

  await page.getByRole('textbox', { name: /^Headline/ }).fill('Klaar')
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Published', { exact: true }).first()).toBeVisible()
})

test('shows chosen fields of filtered items as cards', async ({ page }) => {
  const id = await newPage(page, 'Cards test')
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await picker.getByPlaceholder(/Search/).fill('cards')
  await picker.getByPlaceholder(/Search/).press('Enter')

  const settings = page.getByTestId('data-block-settings')
  await settings.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Pages' }).click()

  // A filter per yes/no field: only pages that search engines may show.
  await settings.getByRole('combobox', { name: 'SEO: Hide from search engines' }).click()
  await page.getByRole('option', { name: 'No', exact: true }).click()

  // What to show: the source's first fields to start with; label one, drop one, add one, reorder.
  const show = page.getByTestId('data-show')
  await expect(show.getByTestId('data-show-title')).toBeVisible()
  await show.getByRole('textbox', { name: 'Label for Slug' }).fill('Adres')
  await show.getByRole('button', { name: 'Stop showing Slug' }).click()
  await show.getByRole('combobox', { name: 'Show another field' }).click()
  await page.getByRole('option', { name: 'Slug' }).click()
  await show.getByRole('button', { name: 'Move Slug up' }).click()

  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const draft = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { type: string, props: Record<string, unknown> }[] } }
  expect(blocksOf(draft.draft.content)[0]).toMatchObject({
    type: 'cards',
    props: { source: 'collection:pages', parameters: { filterSeoNoindex: 'no' }, show: [{ field: 'slug', label: '' }, { field: 'title', label: '' }] }
  })
})

test('makes a page the template of the posts, showing their fields', async ({ page }) => {
  // One template per collection: free the posts' template an earlier run may have left.
  const pages = await (await page.request.get('/api/pages?perPage=100')).json() as { items: { id: string, template: { collection: string } | null }[] }
  for (const other of pages.items.filter(item => item.template?.collection === 'posts')) {
    await page.request.patch(`/api/pages/${other.id}`, { data: { template: null } })
  }
  const id = await newPage(page, 'Post template')
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await picker.getByPlaceholder(/Search/).fill('hero')
  await picker.getByPlaceholder(/Search/).press('Enter')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  // Page settings: a template for posts, at /blog-<id>/….
  await page.getByRole('tab', { name: 'Page' }).click()
  await page.getByRole('combobox', { name: 'Template for' }).click()
  await page.getByRole('option', { name: 'Posts' }).click()
  const path = `blog-${id.slice(0, 8)}`
  await page.getByRole('textbox', { name: 'Address of the items' }).fill(path)
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect(page.getByText('Page settings saved').first()).toBeVisible()

  // Blocks outside Lists can now show the post's fields.
  await outline(page).locator('[data-block-type="hero"]').first().click()
  await page.getByRole('button', { name: 'Show an item field: Headline' }).click()
  await page.getByRole('menuitem', { name: 'Title' }).click()
  await expect(page.getByTestId('bound-field')).toContainText('Title')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const saved = await (await page.request.get(`/api/pages/${id}`)).json() as { template: unknown, draft: { content: { props: Record<string, unknown> }[] } }
  expect(saved.template).toEqual({ collection: 'posts', path })
  expect(blocksOf(saved.draft.content)[0]!.props.headline).toEqual({ bind: 'title' })
})

test('builds a list from a collection and binds a block to the item', async ({ page }) => {
  const id = await newPage(page, 'List test')
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await picker.getByPlaceholder(/Search/).fill('list')
  await picker.getByPlaceholder(/Search/).press('Enter')

  // Data: the pages, ordered by title.
  const settings = page.getByTestId('data-block-settings')
  await settings.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Pages' }).click()
  await expect(settings.getByText('Number of items')).toBeVisible()

  // A hero inside the list shows each item's title.
  await outline(page).locator('[data-block-type="list"]').getByRole('button', { name: 'Add' }).click()
  await picker.getByPlaceholder(/Search/).fill('hero')
  await picker.getByPlaceholder(/Search/).press('Enter')
  // Only item fields that fit: no page field is an image, and the page's blocks never read as a headline.
  await expect(page.getByRole('button', { name: 'Show an item field: Image' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Show an item field: Headline' }).click()
  await expect(page.getByRole('menuitem', { name: 'Content' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Title' }).click()
  await expect(page.getByTestId('bound-field')).toContainText('Title')

  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const draft = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { type: string, props: Record<string, unknown>, children: { props: Record<string, unknown> }[] }[] } }
  expect(blocksOf(draft.draft.content)[0]).toMatchObject({ type: 'list', props: { source: 'collection:pages', parameters: { limit: 12 } }, children: [{ props: { headline: { bind: 'title' } } }] })
})

test('asks before removing a block with children, from the keyboard too', async ({ page }) => {
  await newPage(page, 'Remove test')
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await picker.getByPlaceholder(/Search/).fill('columns')
  await picker.getByPlaceholder(/Search/).press('Enter')
  const row = outline(page).locator('[data-block-type="columns"]').first()
  await expect(row).toBeVisible()

  // Delete on the selected container asks; cancelling keeps it.
  await row.getByRole('button', { name: /^Columns/ }).first().click()
  await page.keyboard.press('Delete')
  const dialog = page.getByRole('dialog', { name: /Remove this .* with its blocks\?/ })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(row).toBeVisible()

  // The row menu asks too; confirming removes it.
  await outline(page).getByRole('button', { name: 'Actions for Columns' }).first().click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await page.getByRole('dialog', { name: /Remove this .* with its blocks\?/ }).getByRole('button', { name: 'Remove' }).click()
  await expect(outline(page).locator('[data-block-type="columns"]')).toHaveCount(0)
})

test('shows a conflict when someone else saved the page meanwhile', async ({ page, context }) => {
  const id = await newPage(page, 'Conflict test')
  const other = await context.newPage()
  await other.goto(`/pages/${id}`)

  // Someone else adds a block and it saves.
  await outline(other).getByRole('button', { name: 'Add block' }).click()
  await other.getByRole('dialog', { name: 'Add block' }).getByPlaceholder(/Search/).fill('spacer')
  await other.getByRole('dialog', { name: 'Add block' }).getByPlaceholder(/Search/).press('Enter')
  await expect(other.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  // This tab still has the old version: its save is refused, and the dialog offers the ways out.
  await outline(page).getByRole('button', { name: 'Add block' }).click()
  await page.getByRole('dialog', { name: 'Add block' }).getByPlaceholder(/Search/).fill('hero')
  await page.getByRole('dialog', { name: 'Add block' }).getByPlaceholder(/Search/).press('Enter')
  const conflict = page.getByRole('dialog', { name: 'Someone else saved this page' })
  await expect(conflict).toBeVisible({ timeout: 10_000 })
  await expect(conflict.getByRole('button', { name: 'Reload their version' })).toBeVisible()
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click()
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const draft = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { type: string }[] } }
  expect(blocksOf(draft.draft.content).map(block => block.type)).toEqual(['hero'])
  await other.close()
})

test('saves the canonical URL and finds pages changed since publishing', async ({ page }) => {
  const id = await newPage(page, `Canoniek ${Date.now()}`)
  expect((await page.request.post(`/api/pages/${id}/publish`, { data: {} })).ok()).toBe(true)
  expect((await page.request.patch(`/api/pages/${id}`, { data: { seo: { canonical: 'https://elders.example/origineel' } } })).ok()).toBe(true)
  const saved = await (await page.request.get(`/api/pages/${id}`)).json() as { seo: { canonical?: string }, latestVersionId: string }
  expect(saved.seo.canonical).toBe('https://elders.example/origineel')
  // A draft that is not live yet: the page is "changed since publishing".
  expect((await page.request.put(`/api/pages/${id}/draft`, { data: { content: [{ id: 'ruimte', type: 'spacer', variant: 'space', props: { size: 'md' } }], baseVersionId: saved.latestVersionId, note: 'Nog niet live' } })).ok()).toBe(true)

  await page.goto('/pages')
  await page.getByRole('combobox').filter({ hasText: /All/ }).first().click()
  await page.getByRole('option', { name: 'Changed since publishing' }).click()
  await expect(page).toHaveURL(/\/pages/)
  await expect(page.getByRole('row').filter({ hasText: 'Canoniek' }).first()).toContainText('Changes')
})

test('reorders blocks by dragging them in the outline', async ({ page }) => {
  const hero = (id: string, headline: string) => ({ id, type: 'hero', variant: 'centered', props: { eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } })
  const created = await page.request.post('/api/pages', { data: { title: 'Slepen', slug: `slepen-${Date.now()}`, content: [hero('drag-a', 'Eerste'), hero('drag-b', 'Tweede')] } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)

  // The second block's handle, dropped on the top half of the first: it goes first.
  const second = outline(page).locator('[data-block-id="drag-b"] .outline-handle').first()
  const first = outline(page).locator('[data-block-id="drag-a"]').first()
  await second.dragTo(first, { targetPosition: { x: 20, y: 4 } })
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const draft = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { id: string }[] } }
  expect(blocksOf(draft.draft.content).map(block => block.id)).toEqual(['drag-b', 'drag-a'])
})
