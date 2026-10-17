import { expect, test } from '../test'

test('creates a page and finds it in the list', async ({ page }) => {
  const title = `About us ${Date.now()}`
  await page.goto('/pages')
  await page.getByRole('button', { name: 'New page' }).click()

  const modal = page.getByRole('dialog', { name: 'New page' })
  await modal.getByLabel('Title').fill(title)
  await expect(modal.getByLabel('Slug')).not.toHaveValue('')
  await modal.getByRole('button', { name: 'Create' }).click()
  await expect(page).toHaveURL(/\/pages\/[0-9a-f-]{36}$/)

  await page.goto('/pages')
  await page.getByPlaceholder('Search title or slug…').fill(title)
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible()
})

test('refuses a slug that is already taken', async ({ page }) => {
  const slug = `taken-${Date.now()}`
  for (const attempt of [1, 2]) {
    await page.goto('/pages')
    await page.getByRole('button', { name: 'New page' }).click()
    const modal = page.getByRole('dialog', { name: 'New page' })
    await modal.getByLabel('Title').fill(`Taken ${attempt}`)
    await modal.getByLabel('Slug').fill(slug)
    await modal.getByRole('button', { name: 'Create' }).click()
    if (attempt === 1) await expect(page).toHaveURL(/\/pages\/[0-9a-f-]{36}$/)
    else await expect(modal).toBeVisible()
  }
})

test('opens pages in their own screen, not the generic collection screens', async ({ page }) => {
  const created = await page.request.post('/api/pages', { data: { title: 'Omleiding', slug: `omleiding-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  await page.goto('/collections/pages')
  await expect(page).toHaveURL(/\/pages$/)
  await page.goto(`/collections/pages/${id}`)
  await expect(page).toHaveURL(new RegExp(`/pages/${id}$`))
  await page.goto('/collections/pages/new')
  await expect(page).toHaveURL(/\/pages$/)
})
