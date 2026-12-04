import { expectAccessible } from '../a11y.ts'
import { setUpEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * The Lists tab of the Email screen (decision 0013 point 24.8): every module's mailing lists with who is subscribed,
 * waiting, unsubscribed and suppressed, the sends against the module's cap, and one list's subscribers by status. A sign-up
 * through core's fixture module newsletter-probe makes the list; its confirmation mail goes nowhere, so the person waits.
 */
test('shows a plugin\'s list with its counts, and who is on it by status', async ({ page }) => {
  await setUpEmail(page.request)
  // Installed switched off (e2e/server.ts), so no other screen has it.
  expect((await page.request.put('/api/packages/catalog/newsletter-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
  try {
    const address = `lists-${Date.now()}@voorbeeld.test`
    expect((await page.request.post('/api/v1/account/newsletter-probe/subscribe', { data: { address } })).ok()).toBe(true)

    await page.goto('/email')
    await page.getByTestId('email-tabs').getByRole('link', { name: 'Lists' }).click()
    await expect(page).toHaveURL(/\/email\/lists$/)
    await expect(page.getByRole('heading', { name: 'Mailing lists' })).toBeVisible()
    await expect(page.getByTestId('email-lists-totals')).toContainText('Waiting for confirmation')
    const row = page.getByTestId('email-lists-table').getByRole('row', { name: /launch/ })
    await expect(row).toContainText('Module newsletter-probe')
    await expect(page.getByTestId('email-lists-objections')).toBeVisible()
    await expectAccessible(page)

    await row.getByRole('link', { name: 'launch' }).click()
    await expect(page).toHaveURL(/\/email\/lists\/newsletter-probe\/launch$/)
    const subscribers = page.getByTestId('email-list-subscribers')
    await expect(subscribers.getByRole('row', { name: new RegExp(address) })).toContainText('Waiting')
    await expectAccessible(page)

    await page.getByTestId('email-list-status').click()
    await page.getByRole('option', { name: 'Subscribed', exact: true }).click()
    await expect(subscribers.getByRole('row', { name: new RegExp(address) })).toHaveCount(0)
    await expect(subscribers).toContainText('Nobody with this status')

    // On a phone the page never scrolls sideways.
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/email/lists')
    await expect(page.getByTestId('email-lists-table')).toContainText('waiting')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  } finally {
    expect((await page.request.put('/api/packages/catalog/newsletter-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
  }
})
