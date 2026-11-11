import { expect, test } from '../test.ts'

// Two places (navigation rework N1): work in the main sidebar, and the settings area with a menu of its own, reached by
// one Settings link at the foot and left by "Back to work". Every screen stays reachable on a laptop screen.
test('the sidebar holds daily work, and the settings area its own menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  // Work: the inbox, the content, the plugins' pages; no admin screens, no "Extensions", no AI changes of its own.
  await expect(sidebar.getByRole('link', { name: 'Form submissions' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Reviews' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'AI changes' })).toHaveCount(0)
  await expect(sidebar.getByRole('link', { name: 'Audit log' })).toHaveCount(0)
  await expect(sidebar.getByText('Extensions')).toHaveCount(0)
  // The footer (the account) stays on the screen.
  await expect(sidebar.locator('[data-slot="footer"]')).toBeInViewport()

  // Settings opens the settings area: its groups, and back.
  await sidebar.getByTestId('settings-link').getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  const menu = page.getByTestId('settings-nav')
  for (const group of ['Site', 'People', 'Connections', 'Plugins', 'Records']) await expect(menu.getByText(group, { exact: true }).first()).toBeVisible()
  await menu.getByRole('link', { name: 'Audit log' }).click()
  await expect(page).toHaveURL(/\/audit$/)
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await page.getByTestId('settings-nav').getByRole('link', { name: 'Back to work' }).click()
  await expect(page.getByTestId('work-nav')).toBeVisible()

  // Opened directly, a settings screen shows the settings menu.
  await page.goto('/team')
  await expect(page.getByTestId('settings-nav').getByRole('link', { name: 'Team', exact: true })).toBeVisible()
})

test('Reviews and AI changes are one queue in two tabs', async ({ page }) => {
  await page.goto('/reviews')
  const tabs = page.getByTestId('review-tabs')
  await tabs.getByRole('link', { name: 'AI changes' }).click()
  await expect(page).toHaveURL(/\/ai-changes$/)
  await expect(page.getByTestId('review-tabs').getByRole('link', { name: 'Reviews' })).toBeVisible()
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
  // The AI changes tab of Reviews, which has no sidebar entry of its own.
  await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
  await page.getByRole('dialog').locator('input').first().fill('AI changes')
  await expect(page.getByRole('dialog').getByRole('option', { name: 'AI changes' })).toBeVisible()
})

test('on a phone the menu opens from the left with the place it is in, and the account at its foot (navigation rework N2)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  const menu = page.getByRole('dialog')
  await expect(menu.getByTestId('work-nav').getByRole('link', { name: 'Form submissions' })).toBeVisible()
  const box = (await menu.boundingBox())!
  expect(box.x).toBeLessThanOrEqual(1)
  expect(box.height).toBeGreaterThan(700)
  await menu.getByTestId('settings-link').getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  await expect(page.getByRole('dialog').getByTestId('settings-nav').getByRole('link', { name: 'Back to work' })).toBeVisible()
})
