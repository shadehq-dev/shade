import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Channels (decision 0013): an admin adds a Slack channel for the message kind of core's fixture module event-probe
 * (`lead`), sends it a test message and reads its delivery log: the host doesn't exist, so the message waits with why.
 * How each chat draws a message, the tries and Send again are tested in
 * `shade/test/modules/channels/channels/server/channels.test.ts`.
 */
test('adds a channel for a plugin\'s kind of message, sends it a test, logs it, and removes it', async ({ page }) => {
  const name = `Support ${Date.now()}`
  await page.goto('/channels')
  await expect(page.getByRole('heading', { name: 'Channels' }).first()).toBeVisible()
  await page.getByTestId('channels-add').click()
  await page.getByTestId('channels-name').fill(name)
  await page.getByTestId('channels-url').fill(`https://hooks-${Date.now()}.invalid/services/T0/B0/x`)
  const add = page.getByRole('button', { name: 'Add', exact: true })
  // A channel needs at least one kind of message.
  await expect(add).toBeDisabled()
  await page.getByRole('checkbox', { name: 'event-probe.lead' }).check()
  await expectAccessible(page)
  await add.click()
  const row = page.getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('event-probe.lead')
  await expect(row).toContainText('Nothing sent yet')
  // The address is a secret: the list shows its host only.
  await expect(row).not.toContainText('/services/')

  await row.getByRole('button', { name: `Send a test: ${name}` }).click()
  await row.getByRole('button', { name: `Log: ${name}` }).click()
  const log = page.getByTestId('channels-log')
  await expect(async () => {
    await row.getByRole('button', { name: `Log: ${name}` }).click()
    await expect(log.getByRole('row', { name: /A test message from SHADE/ })).toContainText('host name was not found', { timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  await expectAccessible(page)

  await row.getByRole('button', { name: `Remove: ${name}` }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByRole('row', { name: new RegExp(name) })).toHaveCount(0)
  const audit = await (await page.request.get('/api/audit?action=channels.test')).json() as { items: unknown[] }
  expect(audit.items.length).toBeGreaterThan(0)
})
