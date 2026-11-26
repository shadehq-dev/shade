import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Usage limits (decision 0004 point 15): the Usage card in Settings shows each limit whoever runs the server set, as used of its
 * maximum with a bar, and "no limit" for the others. Nothing on it can be changed: the limits are in the environment
 * (the test server sets team members and storage, e2e/server.ts).
 */
test('shows the operator\'s limits on the Usage card, read only', async ({ page }) => {
  await page.goto('/settings#usage')
  const card = page.getByTestId('usage-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('Set by whoever runs your server.')

  const members = card.getByTestId('usage-team-members')
  await expect(members).toContainText(/Team members\s*\d+ of 1,000/)
  await expect(members.getByRole('progressbar')).toBeVisible()
  await expect(card.getByTestId('usage-storage')).toContainText('of 10 GB')
  await expect(card.getByTestId('usage-entries')).toContainText('no limit')
  await expect(card.getByTestId('usage-entries').getByRole('progressbar')).toHaveCount(0)
  await expect(card.getByRole('button')).toHaveCount(0)
  await expect(page.getByTestId('limits-banner')).toHaveCount(0)
  await expectAccessible(page)

  // The same numbers over the API, for those who may read the settings.
  const usage = await (await page.request.get('/api/settings/usage')).json()
  expect(usage.limits.find((row: { limit: string }) => row.limit === 'team-members')).toMatchObject({ max: 1000, level: 0 })
})
