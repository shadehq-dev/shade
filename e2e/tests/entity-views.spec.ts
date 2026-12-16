import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'
import { toasts } from '../helpers.ts'

/*
 * The generated admin list and form of a record entity (RS5e), on the record entity of core's tests
 * (`test-entities.widgets`, registered by the test servers with SHADE_TEST_ENTITIES): the list at
 * /entities/test-entities/widgets, driven by the entity's descriptor — columns, filters, keyset paging, the phone line,
 * and the form in the sheet layout: create, edit, delete. The service, routes and permissions behind it are tested in
 * shade/test/kernel/entities/records.test.ts.
 */

const PATH = '/entities/test-entities/widgets'
const API = '/api/test-entities/widgets'

interface Widget { id: string, data: { title?: string, kind?: string }, meta: { deletedAt: string | null } }

/** Empties the entity (to the trash, where the entity deletes), so the spec starts from a known list. */
async function clean(request: import('@playwright/test').APIRequestContext) {
  const all = await (await request.get(`${API}?trashed=all&limit=100`)).json() as { items: Widget[] }
  for (const widget of all.items) {
    expect((await request.delete(`${API}/${widget.id}`)).ok()).toBe(true)
  }
}

test('the generated list and form: list, filter, page, create, edit, delete, on a phone and accessible', async ({ page }) => {
  await clean(page.request)
  // Twenty-five rows: two pages at the default twenty.
  for (let index = 1; index <= 25; index++) {
    const created = await page.request.post(API, { data: { data: { title: `Widget ${String(index).padStart(2, '0')}`, kind: index % 2 ? 'a' : 'b' } } })
    expect(created.ok()).toBe(true)
  }

  await page.goto(PATH)
  await expect(page.getByRole('heading', { name: 'Widgets' }).first()).toBeVisible()
  const list = page.getByTestId('entity-list')
  // The first page lists twenty rows, sorted by creation; the pager offers the next page only.
  await expect(list.getByTestId('entity-open')).toHaveCount(20)
  await expect(list.getByTestId('entity-pager')).toContainText('Page 1')
  await expect(list.getByTestId('entity-prev')).toBeDisabled()
  await expect(list.getByTestId('entity-next')).toBeEnabled()

  // The next page holds the remaining five, and goes back again (keyset paging).
  await list.getByTestId('entity-next').click()
  await expect(list.getByTestId('entity-open')).toHaveCount(5)
  await expect(list.getByTestId('entity-pager')).toContainText('Page 2')
  await expect(list.getByTestId('entity-next')).toBeDisabled()
  await list.getByTestId('entity-prev').click()
  await expect(list.getByTestId('entity-open')).toHaveCount(20)

  // Search narrows the list (the descriptor says the title asks for search): "Widget 1" is in Widget 10–19.
  await list.getByRole('textbox', { name: 'Search…' }).fill('Widget 1')
  await expect(list.getByTestId('entity-open')).toHaveCount(10)
  await list.getByRole('textbox', { name: 'Search…' }).fill('')

  // A filter does too: kind A, through the filters popover.
  await list.getByTestId('list-filters-open').click()
  await page.locator('#entity-filter-kind').click()
  await page.getByRole('option', { name: 'A', exact: true }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(list.getByTestId('entity-open')).toHaveCount(13) // the odd ones of 25
  await expect(list.getByTestId('list-filters-active')).toContainText('Kind: A')
  await list.getByTestId('list-filters-active').getByRole('button', { name: /Remove the filter/ }).click()
  await expect(list.getByTestId('entity-open')).toHaveCount(20)

  // Create: "New" opens the generated form in the sheet layout, Save posts the record.
  await list.getByTestId('entity-new').click()
  const form = page.getByTestId('entity-form')
  await expect(form).toBeVisible()
  await form.getByLabel('Title').fill('Created in the browser')
  await form.getByTestId('entity-save').click()
  await expect(toasts(page).getByText('Widget created')).toBeVisible()
  await expect(list.getByTestId('entity-open').filter({ hasText: 'Created in the browser' })).toHaveCount(1)

  // Edit: a row opens its form, Save patches it.
  await list.getByTestId('entity-open').filter({ hasText: 'Created in the browser' }).click()
  await expect(page.getByTestId('entity-form')).toBeVisible()
  await page.getByTestId('entity-form').getByLabel('Title').fill('Renamed in the browser')
  await page.getByTestId('entity-form').getByTestId('entity-save').click()
  await expect(toasts(page).getByText('Widget saved')).toBeVisible()
  await expect(list.getByTestId('entity-open').filter({ hasText: 'Renamed in the browser' })).toHaveCount(1)

  // Delete: behind a question, the row leaves the list (the entity deletes to the trash).
  await list.getByTestId('entity-open').filter({ hasText: 'Renamed in the browser' }).click()
  await page.getByTestId('entity-form').getByTestId('entity-delete').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(toasts(page).getByText('Widget deleted')).toBeVisible()
  await expect(list.getByTestId('entity-open').filter({ hasText: 'Renamed in the browser' })).toHaveCount(0)

  // Accessible, with the form open as well.
  await expectAccessible(page)
  await list.getByTestId('entity-open').first().click()
  await expectAccessible(page)

  // On a phone the wide-only columns hide and their values sit on the first cell's second line; the form opens as a sheet.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(PATH)
  await expect(list.getByTestId('entity-open')).toHaveCount(20)
  await expect(list.locator('th', { hasText: 'Kind' })).toBeHidden()
  await expect(list.locator('tbody tr').first()).toContainText('Kind:')
  await list.getByTestId('entity-open').first().click()
  await expect(page.getByRole('dialog').getByTestId('entity-form')).toBeVisible()
  await expectAccessible(page)

  await clean(page.request)
})
