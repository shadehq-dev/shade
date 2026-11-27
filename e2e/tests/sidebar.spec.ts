import { createTeamMember, signIn } from '../helpers.ts'
import { expect, test } from '../test.ts'

// Two places: work in the main sidebar, in sections, and the settings area with a menu of its own, reached by one
// Settings link in the pinned foot and left by "Back to work". Every screen stays reachable on a laptop screen.
test('the sidebar holds daily work in sections, and the settings area its own menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  // Work: Home, the sections that hold something (the customers among them), the plugins' pages; no admin screens, no
  // "Extensions", and no section with nothing in it.
  const work = page.getByTestId('work-nav')
  await expect(work.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(work.getByRole('link', { name: 'AI changes' })).toBeVisible()
  await expect(work.getByText('Customers', { exact: true })).toBeVisible()
  await expect(work.getByRole('link', { name: 'Contacts' })).toBeVisible()
  await expect(work.getByRole('link', { name: 'Organisations' })).toBeVisible()
  await expect(work.getByText('Bookings', { exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole('link', { name: 'Audit log' })).toHaveCount(0)
  await expect(sidebar.getByText('Extensions')).toHaveCount(0)
  // The foot (the Trash, Settings and the account) stays on the screen, out of the sections.
  const foot = page.getByTestId('sidebar-foot')
  await expect(foot.getByRole('link', { name: 'Trash' })).toBeInViewport()
  await expect(work.getByRole('link', { name: 'Trash' })).toHaveCount(0)
  await expect(sidebar.locator('[data-slot="footer"]')).toBeInViewport()

  // Settings opens the settings area at its home: every settings screen as a card in the menu's groups, and back.
  await foot.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings-home$/)
  const menu = page.getByTestId('settings-nav')
  const groups = ['Your business', 'Team and access', 'Connections', 'Plugins', 'Records and safety']
  for (const group of groups) await expect(menu.getByText(group, { exact: true }).first()).toBeVisible()
  const home = page.getByTestId('settings-home')
  await expect(home.getByRole('heading', { level: 2 })).toHaveText(groups)
  // Email is the business's own setting now, next to General's sections, such as Languages.
  await expect(home.getByRole('region', { name: 'Your business' }).getByRole('link', { name: 'Email' })).toBeVisible()
  await expect(home.getByRole('region', { name: 'Your business' }).getByRole('link', { name: 'Languages' })).toBeVisible()
  // The filter keeps the cards whose name (or group's name) holds its words, and says so when none does.
  const filter = home.getByRole('searchbox', { name: 'Filter settings' })
  await filter.fill('audit')
  await expect(home.getByRole('link')).toHaveText(['Audit log'])
  await filter.fill('connections')
  await expect(home.getByRole('heading', { level: 2 })).toHaveText(['Connections'])
  await filter.fill('nothing like this')
  await expect(home.getByRole('status')).toHaveText('No settings match.')
  await filter.fill('')
  await expect(home.getByRole('status')).toHaveText('')
  await expect(menu.getByRole('link', { name: 'Contacts' })).toHaveCount(0)
  // The same foot here: the Trash and Settings stay where they were.
  await expect(foot.getByRole('link', { name: 'Trash' })).toBeVisible()
  await menu.getByRole('link', { name: 'Audit log' }).click()
  await expect(page).toHaveURL(/\/audit$/)
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await page.getByTestId('settings-nav').getByRole('link', { name: 'Back to work' }).click()
  await expect(page.getByTestId('work-nav')).toBeVisible()

  // Opened directly, a settings screen shows the settings menu.
  await page.goto('/team')
  await expect(page.getByTestId('settings-nav').getByRole('link', { name: 'Team', exact: true })).toBeVisible()
})

test('search finds every screen and each card of the site\'s settings, and opens it there (navigation rework N2)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
  const search = page.getByRole('dialog')
  await search.locator('input').first().fill('Data retention')
  await search.getByRole('option', { name: 'Data retention' }).click()
  await expect(page).toHaveURL(/\/settings#retention$/)
  await expect(page.locator('#retention')).toBeInViewport()
})

test('on a phone the menu opens from the left with the place it is in, and the account at its foot (navigation rework N2)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  // The menu is named for what it is, not after the button that opened it.
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu.getByTestId('work-nav').getByRole('link', { name: 'AI changes' })).toBeVisible()
  const box = (await menu.boundingBox())!
  expect(box.x).toBeLessThanOrEqual(1)
  expect(box.height).toBeGreaterThan(700)
  await menu.getByTestId('sidebar-foot').getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings-home$/)
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  await expect(page.getByRole('dialog').getByTestId('settings-nav').getByRole('link', { name: 'Back to work' })).toBeVisible()
})

test('a group closed by hand stays closed after a reload, kept as a list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const group = page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' })
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  const stored = await page.evaluate(() => localStorage.getItem('shade:sidebar-open'))
  expect(Array.isArray(JSON.parse(stored!))).toBe(true)
  await page.reload()
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' })).toHaveAttribute('aria-expanded', 'false')
  await page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' }).click()
  await page.reload()
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' })).toHaveAttribute('aria-expanded', 'true')
})

test('the appearance follows the system until someone picks one, and can go back to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveClass(/dark/)
  const appearance = async () => {
    await page.locator('#dashboard-sidebar-default [data-slot="footer"]').getByRole('button').click()
    await page.getByRole('menuitem', { name: 'Appearance' }).click()
  }
  await appearance()
  await expect(page.getByRole('menuitemcheckbox', { name: 'System' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menuitemcheckbox', { name: 'Light' }).click()
  await expect(html).not.toHaveClass(/dark/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await appearance()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menuitemcheckbox', { name: 'System' }).click()
  await expect(html).toHaveClass(/dark/)
})

test('the settings home tells a team member with no settings to open so, without a filter', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `ed-settings-${stamp}@voorbeeld.test`
  const password = `settings-home-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Settings', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const ed = await context.newPage()
  await signIn(ed, email, password)
  await expect(ed.getByTestId('sidebar-foot').getByRole('link', { name: 'Settings' })).toHaveCount(0)
  await ed.goto('/settings-home')
  const home = ed.getByTestId('settings-home')
  await expect(home.getByRole('status')).toHaveText('You have no settings to open.')
  await expect(home.getByRole('searchbox')).toHaveCount(0)
  await context.close()
})
