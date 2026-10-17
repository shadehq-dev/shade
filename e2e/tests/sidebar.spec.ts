import { expect, test } from '../test'

// The sidebar on a laptop screen (frontend plan step 6): Admin is a group that starts closed, every screen stays
// reachable, and the group of the current screen opens by itself.
test('the sidebar fits a laptop screen and reaches every screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  await expect(sidebar.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0)
  // The footer (deploy status, account) stays on the screen.
  await expect(sidebar.locator('[data-slot="footer"]')).toBeInViewport()

  await sidebar.getByRole('button', { name: 'Admin', exact: true }).click()
  await sidebar.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)

  // Opened directly, a screen's group is open.
  await page.goto('/audit')
  await expect(sidebar.getByRole('link', { name: 'Audit log', exact: true })).toBeVisible()
})
