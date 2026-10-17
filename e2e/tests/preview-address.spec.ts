import { expect, test } from '../test'

/*
 * The Preview address (decision 0047, replacing the own-site switch of 0042): without it the page editor has no live
 * preview and says why, while the theme, layout and redirects stay; setting it in Settings brings the preview back.
 */
test('shows the live preview only with a Preview address, and keeps the site features without one', async ({ page }) => {
  const created = await page.request.post('/api/pages', { data: { title: `Preview ${Date.now()}`, slug: `preview-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  const before = await (await page.request.get('/api/settings')).json() as { previewUrl: string | null }
  const address = before.previewUrl ?? 'http://localhost:4321'
  expect((await page.request.patch('/api/settings', { data: { previewUrl: null } })).ok()).toBe(true)
  try {
    await page.goto('/')
    // Nothing is switched off: theme and redirects serve every frontend.
    const sidebar = page.locator('#dashboard-sidebar-default')
    // The admin screens are a group of their own, closed at first.
    await sidebar.getByRole('button', { name: 'Admin', exact: true }).click()
    await expect(sidebar.getByRole('link', { name: 'Theme', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Redirects', exact: true })).toBeVisible()
    expect((await page.request.get('/api/redirects')).status()).toBe(200)
    // A preview link needs the address.
    expect((await page.request.post(`/api/pages/${id}/preview`, { data: {} })).status()).toBe(409)

    await page.goto(`/pages/${id}`)
    await expect(page.getByTestId('editor-no-preview')).toBeVisible()
  } finally {
    // Set again through the settings screen.
    await page.goto('/settings')
    await page.getByRole('textbox', { name: 'Preview address' }).fill(address)
    await page.getByRole('button', { name: 'Save' }).first().click()
    await expect(page.getByText('Settings saved').first()).toBeVisible()
  }
  expect((await (await page.request.get('/api/settings')).json() as { previewUrl: string | null }).previewUrl).toBe(address)
  await page.goto(`/pages/${id}`)
  await expect(page.getByTestId('editor-no-preview')).toHaveCount(0)
  await expect(page.locator('iframe')).toHaveAttribute('src', new RegExp(`^${address}/preview\\?token=`))
})
