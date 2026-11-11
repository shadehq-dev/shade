import { headingTree } from '../content.ts'
import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

// The admin's main screens (decision 0016). Runs last, so the earlier tests left content on every screen. The website's
// screens (pages, theme, redirects) are the website plugin's: its own browser tests check them (decision 0013).
const screens = ['/', '/media', '/form-submissions', '/collections/entry-probe-posts', '/collections/forms', '/team', '/tokens', '/plugins', '/email', '/payments', '/users', '/settings', '/privacy', '/audit', '/errors', '/account', '/plugins/dev-probe/probe']

for (const path of screens) {
  test(`${path} meets WCAG 2.1 AA`, async ({ page }) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    // Fonts that load late (a font file's "Aa" sample on /media) change the page during the scan: wait for them.
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await expectAccessible(page)
  })
}

test('an entry with a tree meets WCAG 2.1 AA in its editor', async ({ page }) => {
  const created = await page.request.post('/api/collections/entry-probe-pages', { data: { data: { title: 'Toegankelijk', slug: `a11y-${Date.now()}`, content: headingTree('Toegankelijk') } } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/collections/entry-probe-pages/${id}`)
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)
})

test('a singleton\'s editor meets WCAG 2.1 AA, with the status in its own row', async ({ page }) => {
  // Published, then changed again: the badge reads "Unpublished changes".
  type Menu = { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }
  const save = async (note: string) => {
    const menu = await (await page.request.get('/api/collections/entry-probe-menu/singleton')).json() as Menu
    expect((await page.request.put(`/api/collections/entry-probe-menu/${menu.id}`, { data: { data: { ...menu.data, note }, baseVersionId: menu.meta.latestVersionId } })).ok()).toBe(true)
    return menu.id
  }
  const id = await save(`Toegankelijk ${Date.now()}`)
  expect((await page.request.post(`/api/collections/entry-probe-menu/${id}/publish`)).ok()).toBe(true)
  await save(`Toegankelijk later ${Date.now()}`)
  await page.goto('/collections/entry-probe-menu/singleton')
  await expect(page.getByText('Unpublished changes', { exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)
})
