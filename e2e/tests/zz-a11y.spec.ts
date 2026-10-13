import { test } from '@playwright/test'
import { expectAccessible } from '../a11y'

// The admin's main screens (decision 0019). Runs last, so the earlier tests left content on every screen.
const screens = ['/', '/pages', '/media', '/redirects', '/form-submissions', '/analytics', '/collections/posts', '/collections/forms', '/users', '/tokens', '/plugins', '/email', '/payments', '/visitors', '/settings', '/privacy', '/audit', '/theme', '/account', '/plugins/commerce/orders', '/plugins/appointments/appointments']

for (const path of screens) {
  test(`${path} meets WCAG 2.1 AA`, async ({ page }) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await expectAccessible(page)
  })
}

test('the page editor meets WCAG 2.1 AA', async ({ page }) => {
  const created = await page.request.post('/api/pages', { data: { title: 'Toegankelijk', slug: `a11y-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)
  await page.waitForLoadState('networkidle')
  // The preview iframe is the site, checked by the site's own tests.
  await expectAccessible(page, { exclude: ['iframe'] })
})
