import { headingTree } from '../content.ts'
import { expect, test } from '../test.ts'
import { openSection } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

// The admin's main screens (decision 0015). Runs last, so the earlier tests left content on every screen. The website's
// screens (pages, theme, redirects) are the website plugin's: its own browser tests check them (decision 0012).
const screens = ['/', '/media', '/trash', '/collections/entry-probe-posts', '/team', '/tokens', '/plugins', '/email', '/accounts', '/settings-home', '/settings', '/privacy', '/audit', '/errors', '/profile', '/appearance', '/plugins/dev-probe/probe', '/plugin-settings/slot-probe']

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

// What opens over a screen (accessibility review G4): the search palette and the phone's sidebar, both dialogs.
test('the search palette, open, meets WCAG 2.1 AA', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
  const search = page.getByRole('dialog')
  await expect(search.getByRole('option', { name: 'Home', exact: true })).toBeVisible()
  await expectAccessible(page)
  // Filtered: checked once the list has settled on what was typed.
  await search.locator('input').first().fill('Data retention')
  await expect(search.getByRole('option', { name: 'Data retention' })).toBeVisible()
  await expect(search.getByRole('option', { name: 'Home', exact: true })).toHaveCount(0)
  await expectAccessible(page)
})

test('the sidebar on a phone, open, meets WCAG 2.1 AA', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  await expect(page.getByRole('dialog').getByTestId('work-nav')).toBeVisible()
  await expectAccessible(page)
})

// The admin follows the system's colour mode: the dark mode's contrast is checked too.
for (const path of ['/', '/collections/entry-probe-posts', '/settings']) {
  test(`${path} meets WCAG 2.1 AA in dark mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await expectAccessible(page)
  })
}

// Keyboard (accessibility review G4): past the sidebar in one key.
test('a screen reader hears the new screen\'s title after moving to another screen, while focus stays where it was', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const announcer = page.locator('#screen-announcer')
  await expect(announcer).toHaveAttribute('aria-live', 'polite')
  // Not a status role: that would be read as a message, and screens use their own.
  expect(await announcer.getAttribute('role')).toBeNull()
  const link = (await openSection(page, 'Content')).getByRole('link', { name: 'AI changes' })
  await link.focus()
  await link.press('Enter')
  await expect(page).not.toHaveURL(/\/$/)
  await expect(announcer).not.toBeEmpty()
  expect(`${await announcer.innerText()} · SHADE`).toBe(await page.title())
  // Focus is left alone: the link that was used still has it, or the screen moved it on itself.
  expect(await page.evaluate(() => document.activeElement?.closest('#screen-announcer'))).toBeNull()
})

test('a skip link, first on every screen, takes the keyboard past the sidebar to the screen\'s content', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Settings' }).first()).toBeVisible()
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page).toHaveURL(/\/settings$/)
  // The next Tab is inside the content, not back in the sidebar.
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
})
