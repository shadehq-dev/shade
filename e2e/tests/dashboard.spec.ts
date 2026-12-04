import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The dashboard's cards (decision 0012 point 22): the built-in layout until someone arranges one, a member's own layout on
 * top of the instance default, and a card of a module that is off left out, and kept.
 */
test('shows the built-in layout, then the default, then a member\'s own, each in its order and sizes', async ({ page }) => {
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.request.delete('/api/dashboard/layout?scope=default')
  await page.goto('/')
  const cards = page.getByTestId('dashboard-cards')
  await expect(cards.getByTestId('card-core-greeting')).toBeVisible()

  // The instance default, set by an admin: what everyone without a layout of their own sees.
  const saved = await page.request.put('/api/dashboard/layout', { data: { scope: 'default', cards: [{ card: 'core:greeting', size: 'medium' }, { card: 'no-such-plugin:cards', size: 'small' }] } })
  expect(saved.ok()).toBe(true)
  await page.reload()
  await expect(cards.locator('> div')).toHaveCount(1)
  await expect(cards.getByTestId('card-core-greeting')).toHaveClass(/lg:col-span-6/)
  // The card of a module that isn't there is kept in the layout, and left out of the page.
  expect((await (await page.request.get('/api/dashboard/layout')).json()).cards).toHaveLength(2)

  // Their own, on top of it; resetting it brings the default back.
  expect((await page.request.put('/api/dashboard/layout', { data: { scope: 'own', cards: [{ card: 'core:greeting', size: 'wide' }] } })).ok()).toBe(true)
  await page.reload()
  await expect(cards.getByTestId('card-core-greeting')).toHaveClass(/lg:col-span-12/)
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.reload()
  await expect(cards.getByTestId('card-core-greeting')).toHaveClass(/lg:col-span-6/)
  await page.request.delete('/api/dashboard/layout?scope=default')
})

test('customizes the dashboard: remove, add from the list, size, save, then reset to the default (D2)', async ({ page }) => {
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.goto('/')
  await page.getByTestId('dashboard-customize').click()
  const editor = page.getByTestId('dashboard-editor')
  const greeting = editor.getByTestId('editor-card-core-greeting')
  await expect(greeting).toBeVisible()

  // Removed, then added back from the list, with what it shows.
  await greeting.getByRole('button', { name: 'Remove Greeting' }).click()
  await expect(greeting).toHaveCount(0)
  await editor.getByRole('button', { name: 'Add a card' }).click()
  const list = page.getByTestId('dashboard-add-list')
  await expect(list).toContainText('A greeting and your quick actions')
  await list.getByRole('button', { name: /Greeting/ }).click()
  await expect(greeting).toBeVisible()

  // Its size, among those it allows (medium or wide), shown in the preview at once.
  await greeting.getByRole('combobox', { name: 'Size of Greeting' }).click()
  await page.getByRole('option', { name: 'Medium' }).click()
  await expect(page.getByTestId('dashboard-cards').getByTestId('card-core-greeting')).toHaveClass(/lg:col-span-6/)
  await expectAccessible(page)
  await page.getByTestId('dashboard-save').click()
  await expect(page.getByText('Dashboard saved').first()).toBeVisible()
  const saved = await (await page.request.get('/api/dashboard/layout')).json() as { source: string, cards: { card: string, size: string }[] }
  expect(saved.source).toBe('own')
  expect(saved.cards.find(entry => entry.card === 'core:greeting')?.size).toBe('medium')

  // Reset brings the default back.
  await page.getByTestId('dashboard-customize').click()
  await page.getByRole('button', { name: 'Reset to the default' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to the default' }).click()
  await expect(page.getByText('Your dashboard is the default again').first()).toBeVisible()
  expect((await (await page.request.get('/api/dashboard/layout')).json()).source).not.toBe('own')
})

test('a layout that could not be loaded says so, and Customize waits until it has loaded', async ({ page }) => {
  await page.request.delete('/api/dashboard/layout?scope=own')
  let fail = true
  await page.route('**/api/dashboard/layout', route => (fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/')
  await expect(page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })).toBeVisible()
  await expect(page.getByTestId('dashboard-cards')).toHaveCount(0)
  await expect(page.getByTestId('dashboard-customize')).toBeDisabled()
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('dashboard-cards')).toBeVisible()
  await expect(page.getByTestId('dashboard-customize')).toBeEnabled()
})

test('core card "Edited lately": in the built-in layout, the entry changed last first, linked, with who and when (decision 0012 point 22.1)', async ({ page }) => {
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.request.delete('/api/dashboard/layout?scope=default')
  const stamp = Date.now()
  const created = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: {
    title: `Lately ${stamp}`,
    slug: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  } } })).json() as { id: string }
  const trashed = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: {
    title: `Trashed ${stamp}`,
    slug: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  } } })).json() as { id: string }
  expect((await page.request.delete(`/api/collections/entry-probe-posts/${trashed.id}`)).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { name: string }

  await page.goto('/')
  const card = page.getByTestId('dashboard-edited-lately')
  await expect(page.getByTestId('card-core-edited-lately')).toContainText('Edited lately')
  const first = card.getByRole('listitem').first()
  await expect(first.getByRole('link', { name: `Lately ${stamp}` })).toHaveAttribute('href', `/collections/entry-probe-posts/${created.id}`)
  await expect(first).toContainText(me.name)
  await expect(card).not.toContainText(`Trashed ${stamp}`)
  await expectAccessible(page)
  await first.getByRole('link', { name: `Lately ${stamp}` }).click()
  await expect(page).toHaveURL(new RegExp(`/collections/entry-probe-posts/${created.id}$`))
})
