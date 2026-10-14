import { expect, test } from '@playwright/test'

/*
 * Without an own website (decision 0042): the site-only features go away in the admin and the API, the page editor
 * has no preview, and switching it back on in the settings brings them back.
 */
test('switches the site-only features off without an own website, and on again', async ({ page }) => {
  const created = await page.request.post('/api/pages', { data: { title: `Data only ${Date.now()}`, slug: `data-only-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  expect((await page.request.patch('/api/settings', { data: { ownSite: false } })).ok()).toBe(true)
  try {
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Pages', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Theme', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Redirects', exact: true })).toHaveCount(0)
    // The API refuses them too, once it re-read the switch (within seconds).
    await expect(async () => {
      expect((await page.request.get('/api/redirects')).status()).toBe(403)
    }).toPass({ timeout: 20_000 })

    await page.goto(`/pages/${id}`)
    await expect(page.getByTestId('editor-no-preview')).toBeVisible()
  } finally {
    // Switched back on through the settings screen.
    await page.goto('/settings')
    await page.getByRole('switch', { name: 'This instance has its own website' }).click()
    await page.getByRole('button', { name: 'Save' }).first().click()
    await expect(page.getByRole('link', { name: 'Theme', exact: true })).toBeVisible()
  }
  await expect(async () => {
    expect((await page.request.get('/api/redirects')).status()).toBe(200)
  }).toPass({ timeout: 20_000 })
})
