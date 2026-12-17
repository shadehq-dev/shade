import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * The System status page (decision 0018 point 11.8): an admin opens it from the Settings area's sidebar and sees
 * background work, the space used, the last backup, today's emails and the queues. The test API runs the `all`
 * container role, so background work runs in its own process, and sets a storage limit of 10 GB (e2e/server.ts).
 * What the collector counts is proven in shade/test/modules/operations/status/server/status.test.ts; editors are refused by the
 * route sweep (apps/api/test/sweep/access-table.ts).
 */
test('shows how the instance is doing, read only and accessible', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: 'System status', exact: true }).click()
  await expect(page).toHaveURL(/\/status$/)
  await expect(page.getByTestId('status')).toBeVisible()

  await expect(page.getByTestId('status-worker')).toContainText('Running')
  await expect(page.getByTestId('status-space-database')).toContainText(/MB, no limit|GB, no limit/)
  await expect(page.getByTestId('status-space-storage')).toContainText('of 10 GB')
  await expect(page.getByTestId('status-space-storage').getByRole('progressbar')).toBeVisible()
  await expect(page.getByTestId('status-backups')).toBeVisible()
  await expect(page.getByTestId('status-emails-sent')).toHaveText(/^\d+$/)
  await expect(page.getByTestId('status-queue-email.send')).toContainText('gave up this week')

  await page.getByTestId('status-refresh').click()
  await expect(page.getByTestId('status')).toBeVisible()
  await expectAccessible(page)

  // The same numbers over the API, for admins.
  const status = await (await page.request.get('/api/status')).json()
  expect(status.worker.running).toBe(true)
  expect(status.storage.maxBytes).toBe(10240 * 1024 * 1024)
  expect(status.queues.some((queue: { queue: string }) => queue.queue === 'email.send')).toBe(true)
})
