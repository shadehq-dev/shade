import { expect, test } from '../test'
import { expectAccessible } from '../a11y'

// The admin's main screens (decision 0019). Runs last, so the earlier tests left content on every screen.
const screens = ['/', '/pages', '/media', '/redirects', '/form-submissions', '/collections/posts', '/collections/forms', '/users', '/tokens', '/plugins', '/email', '/payments', '/visitors', '/settings', '/privacy', '/audit', '/errors', '/theme', '/account', '/plugins/dev-probe/probe']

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

test('the footer editor meets WCAG 2.1 AA, with the status in its own row', async ({ page }) => {
  // Published, then changed again: the badge reads "Unpublished changes".
  type Footer = { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }
  const save = async (copyright: string) => {
    const footer = await (await page.request.get('/api/collections/footer/singleton')).json() as Footer
    expect((await page.request.put(`/api/collections/footer/${footer.id}`, { data: { data: { ...footer.data, copyright }, baseVersionId: footer.meta.latestVersionId } })).ok()).toBe(true)
    return footer.id
  }
  const id = await save(`© {year} Toegankelijk ${Date.now()}`)
  expect((await page.request.post(`/api/collections/footer/${id}/publish`)).ok()).toBe(true)
  await save(`© {year} Toegankelijk later ${Date.now()}`)
  await page.goto('/collections/footer/singleton')
  await expect(page.getByText('Unpublished changes', { exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
  // The preview iframe is the site, checked by the site's own tests.
  await expectAccessible(page, { exclude: ['iframe'] })
})
