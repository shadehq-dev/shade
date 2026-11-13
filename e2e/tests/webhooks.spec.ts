import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Outgoing webhooks (decision 0010 point 20): an admin adds an address for an event of core's fixture plugin
 * lead-probe (it sends `lead.received` for each form submission it takes), sees the signing secret once, and reads
 * the address's delivery log: a host that doesn't exist is tried (200 ms apart here, e2e/server.ts) until its circuit
 * breaker opens after five failures (decision 0019 point 13); the delivery then waits, with why, its tries not used up. That a
 * delivery past its tries is not delivered and can be sent again is tested in
 * `shade/test/features/webhooks/server/webhooks.test.ts`.
 */
test('adds a webhook address for a plugin\'s event, shows its secret once, and logs what was sent', async ({ page }) => {
  const stamp = Date.now()
  const url = `https://hooks-${stamp}.invalid/in`
  await page.goto('/webhooks')
  await expect(page.getByRole('heading', { name: 'Webhooks' }).first()).toBeVisible()
  await page.getByTestId('webhooks-add').click()
  await page.getByTestId('webhooks-url').fill(url)
  const add = page.getByRole('button', { name: 'Add', exact: true })
  // An address needs at least one event.
  await expect(add).toBeDisabled()
  await page.getByRole('checkbox', { name: 'lead-probe.lead.received' }).check()
  await add.click()
  const secret = page.getByTestId('webhooks-secret')
  await expect(secret).toContainText('Copy the signing secret now')
  await expect(secret.getByRole('textbox', { name: 'Signing secret' })).toHaveValue(/^whsec_/)
  await expectAccessible(page)
  await secret.getByRole('button', { name: 'Done' }).click()
  const row = page.getByRole('row', { name: new RegExp(url.replaceAll('.', '\\.')) })
  await expect(row).toContainText('lead-probe.lead.received')
  await expect(row).toContainText('Nothing sent yet')

  // A form connected to lead-probe: each submission it takes is an event for the address.
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Lead ${stamp}`,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  expect((await page.request.post(`/api/forms/${created.id}/plugins`, { data: { plugin: 'lead-probe' } })).ok()).toBe(true)
  expect((await page.request.post(`/api/v1/user/forms/${created.id}/submit`, {
    data: { values: { f0: 'Ann', f1: `ann-${stamp}@example.test` }, elapsedMs: 9000 },
    headers: { 'x-forwarded-for': '203.0.113.71' }
  })).ok()).toBe(true)

  // The host doesn't exist: five tries, then its breaker is open and the delivery waits, saying why.
  await row.getByRole('button', { name: `Log: ${url}` }).click()
  const log = page.getByTestId('webhooks-log')
  await expect(async () => {
    await row.getByRole('button', { name: `Log: ${url}` }).click()
    await expect(log.getByRole('row', { name: /lead-probe\.lead\.received/ })).toContainText('5 tries', { timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  const delivery = log.getByRole('row', { name: /lead-probe\.lead\.received/ })
  await expect(delivery).toContainText('waiting to be sent')
  await expect(delivery).toContainText('host name was not found')
  // Waiting, not given up: nothing to send again.
  await expect(delivery.getByRole('button', { name: 'Send again: lead-probe.lead.received' })).toHaveCount(0)

  // Removed, with its log.
  await row.getByRole('button', { name: `Remove: ${url}` }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByRole('row', { name: new RegExp(url.replaceAll('.', '\\.')) })).toHaveCount(0)
  const audit = await (await page.request.get('/api/audit?action=webhooks.create')).json() as { items: unknown[] }
  expect(audit.items.length).toBeGreaterThan(0)
})

test('refuses a change from a form opened before someone else changed the address, and reloads it (the concurrency pass)', async ({ page }) => {
  const url = `https://hooks-${Date.now()}.invalid/in`
  const { endpoint } = await (await page.request.post('/api/webhooks', { data: { url, events: ['lead-probe.lead.received'], description: 'Boekhouding' } })).json() as { endpoint: { id: string, updatedAt: string } }
  try {
    await page.goto('/webhooks')
    await page.getByRole('button', { name: `Change: ${url}` }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Description')).toHaveValue('Boekhouding')
    // Meanwhile another admin switches the address off.
    expect((await page.request.put(`/api/webhooks/${endpoint.id}`, { data: { url, events: ['lead-probe.lead.received'], description: 'Boekhouding', enabled: false, baseUpdatedAt: endpoint.updatedAt } })).ok()).toBe(true)

    // This form still has it on: its save would switch it back on. Refused, said, and reloaded.
    await dialog.getByLabel('Description').fill('Administratie')
    await dialog.getByRole('button', { name: 'Save' }).click()
    const changed = dialog.getByTestId('webhooks-changed')
    await expect(changed).toContainText('Someone else changed this meanwhile')
    expect((await (await page.request.get('/api/webhooks')).json() as { id: string, enabled: boolean }[]).find(item => item.id === endpoint.id)!.enabled).toBe(false)
    await changed.getByRole('button', { name: 'Reload' }).click()
    await expect(changed).toHaveCount(0)
    await expect(dialog.getByLabel('Description')).toHaveValue('Boekhouding')
    await expect(dialog.getByRole('switch', { name: 'Send events to this address' })).not.toBeChecked()
  } finally {
    await page.request.delete(`/api/webhooks/${endpoint.id}`)
  }
})
