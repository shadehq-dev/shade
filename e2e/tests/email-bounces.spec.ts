import { expectAccessible } from '../a11y.ts'
import { setUpEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Bounces and complaints (decision 0013 point 22): an admin blocks an address by hand and unblocks it on the Email screen; a
 * mail to a blocked address is logged as blocked and not sent; choosing Brevo shows the webhook address once, and the
 * webhook refuses a wrong token.
 */
test('blocks and unblocks an address, and a mail to it is logged as blocked', async ({ page }) => {
  await setUpEmail(page.request)
  const address = `blocked-${Date.now()}@voorbeeld.test`
  await page.goto('/email')
  const card = page.getByTestId('email-suppressions')
  await expect(card).toContainText('Blocked addresses')
  await expectAccessible(page)

  await card.getByTestId('email-suppressions-address').fill(address)
  await card.getByTestId('email-suppressions-block').click()
  await expect(page.getByText('The address is blocked').first()).toBeVisible()
  const row = card.getByRole('row', { name: new RegExp(address) })
  await expect(row).toContainText('Blocked by an admin')
  await expect(row).toContainText('Until unblocked')
  // The card keeps its width: the table scrolls inside it, the page never sideways.
  expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // The test email to it is refused before anything is sent, and says why.
  await page.getByLabel('Send a test to').fill(address)
  await page.getByRole('button', { name: 'Send test' }).click()
  await expect(page.getByText('That address is blocked').first()).toBeVisible()
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Blocked' }).click()
  await expect(page.getByRole('row', { name: /SHADE test email/ }).first()).toContainText(address)

  await row.getByRole('button', { name: `Unblock ${address}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Unblock' }).click()
  await expect(page.getByText('The address is unblocked').first()).toBeVisible()
  await expect(card.getByRole('row', { name: new RegExp(address) })).toHaveCount(0)

  // Each change is audited without the address.
  const audit = await (await page.request.get('/api/audit', { params: { action: 'email.suppressions.update', perPage: 10 } })).json() as { items: unknown[] }
  expect(audit.items.length).toBeGreaterThanOrEqual(2)
  expect(JSON.stringify(audit.items)).not.toContain(address)
})

test('shows Brevo\'s webhook address once, and the webhook refuses a wrong token', async ({ page }) => {
  const before = await (await page.request.get('/api/email/settings')).json() as { settings: unknown }
  try {
    await page.goto('/email')
    await page.getByRole('combobox', { name: 'Send with' }).click()
    await page.getByRole('option', { name: 'Brevo' }).click()
    await page.getByLabel('Sender name').fill('Voorbeeld')
    await page.getByLabel('Sender address').fill('info@voorbeeld.test')
    await page.getByLabel('API key').fill('xkeysib-e2e-not-a-real-key')
    await page.getByRole('button', { name: 'Save' }).click()
    const shown = page.getByTestId('email-webhook-address')
    await expect(shown).toHaveValue(/\/api\/v1\/account\/email\/events\/[\w-]+$/)
    await expect(page.getByTestId('email-webhook')).toContainText('It is shown only now')
    await expectAccessible(page)

    // Shown once: after a reload only that it is set up.
    await page.reload()
    await expect(page.getByTestId('email-webhook-address')).toHaveCount(0)
    await expect(page.getByTestId('email-webhook')).toContainText('The webhook is set up')

    // A wrong token: as if the route did not exist.
    expect((await page.request.post('/api/v1/account/email/events/not-the-token', { data: { event: 'hard_bounce', email: 'x@voorbeeld.test' } })).status()).toBe(404)
  } finally {
    if (before.settings) await page.request.put('/api/email/settings', { data: { ...before.settings as object, driver: 'smtp' } })
    else await setUpEmail(page.request)
  }
})
