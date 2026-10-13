import { expect, test } from '@playwright/test'

test('edits and publishes the footer', async ({ page }) => {
  const copyright = `© {year} Sky ${Date.now()}`
  await page.goto('/collections/footer')
  await expect(page).toHaveURL(/\/collections\/footer\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()

  await page.getByRole('textbox', { name: 'Copyright' }).fill(copyright)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('published', { exact: true })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Copyright' })).toHaveValue(copyright)
})

test('opens the navigation and the footer from the sidebar', async ({ page }) => {
  await page.goto('/')
  const sidebar = page.getByRole('navigation').first()
  await page.getByRole('link', { name: 'Navigation', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/navigation\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Navigation' })).toBeVisible()
  await page.getByRole('link', { name: 'Footer', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/footer\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()
  await expect(sidebar).toBeVisible()
})

test('offers to overwrite when someone else saved the entry meanwhile', async ({ page, context }) => {
  const stamp = Date.now()
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title: `Botsing ${stamp}`, slug: `botsing-${stamp}` } } })).json() as { id: string }
  await page.goto(`/collections/posts/${post.id}`)
  const other = await context.newPage()
  await other.goto(`/collections/posts/${post.id}`)
  await other.getByRole('textbox', { name: /^Title/ }).fill(`Hun titel ${stamp}`)
  await other.getByRole('button', { name: 'Save draft' }).click()
  await expect(other.getByText('Draft saved').first()).toBeVisible()

  await page.getByRole('textbox', { name: /^Title/ }).fill(`Mijn titel ${stamp}`)
  await page.getByRole('button', { name: 'Save draft' }).click()
  const dialog = page.getByRole('dialog', { name: 'Someone else saved this entry' })
  await expect(dialog.getByRole('button', { name: 'Reload their version' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Overwrite with mine' }).click()
  await expect.poll(async () => (await (await page.request.get(`/api/collections/posts/${post.id}`)).json() as { data: { title: string } }).data.title).toBe(`Mijn titel ${stamp}`)
  await other.close()
})

test('filters a collection by a range of dates', async ({ page }) => {
  const stamp = Date.now()
  for (const [title, date] of [[`Oud ${stamp}`, '2024-03-01'], [`Nieuw ${stamp}`, '2026-03-01']] as const) {
    expect((await page.request.post('/api/collections/posts', { data: { data: { title, slug: `${title.toLowerCase().replace(' ', '-')}`, date } } })).ok()).toBe(true)
  }
  await page.goto('/collections/posts')
  await page.getByRole('textbox', { name: 'Search…' }).fill(String(stamp))
  await expect(page.getByRole('row').filter({ hasText: String(stamp) })).toHaveCount(2)
  await page.getByLabel('Date from').fill('2025-01-01')
  await expect(page.getByRole('row').filter({ hasText: `Nieuw ${stamp}` })).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: `Oud ${stamp}` })).toHaveCount(0)
  await page.getByLabel('Date from').fill('')
  await page.getByLabel('Date up to and including').fill('2024-12-31')
  await expect(page.getByRole('row').filter({ hasText: `Oud ${stamp}` })).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: `Nieuw ${stamp}` })).toHaveCount(0)
})
