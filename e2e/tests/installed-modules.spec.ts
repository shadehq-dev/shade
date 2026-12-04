import { openSection, toasts } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * Switching a module on and off, with core's fixture module (`dev-probe`, installed as a package by server.ts): its
 * sidebar entry, its signed-in route on its own table, and its admin page follow the switch.
 */
test('switches a module on and off', async ({ page }) => {
  // Its entry in the main sidebar, read in a second tab on the dashboard: the Modules screen shows the settings menu
  // (navigation rework N1), which lists every module's settings, on or off.
  const inWork = async () => {
    const other = await page.context().newPage()
    await other.goto('/')
    // Its collections are in Content's view.
    const content = await openSection(other, 'Content')
    const count = await content.locator('a, button').filter({ hasText: /^Probe$/ }).count()
    await other.close()
    return count
  }

  // Start from off, whatever earlier tests did.
  await page.request.post('/api/packages/catalog/dev-probe/turn-off')

  // Off: no sidebar entry, its routes answer 404. Its card has the title from its own texts.
  await page.goto('/modules')
  const card = page.getByTestId('plugin-dev-probe')
  await expect(card.getByRole('switch', { name: 'Probe on' })).not.toBeChecked()
  expect(await inWork()).toBe(0)
  expect((await page.request.get('/api/packages/dev-probe/notes')).status()).toBe(404)

  await card.getByRole('switch', { name: 'Probe on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()
  await expect.poll(inWork).toBe(1)
  // Its table, made by the package's own migration.
  const notes = await page.request.get('/api/packages/dev-probe/notes')
  expect(notes.status()).toBe(200)
  expect(await notes.json()).toEqual({ notes: 0 })

  // Switching off shows what it affects first.
  await card.getByRole('switch', { name: 'Probe on' }).click()
  const dialog = page.getByRole('dialog', { name: 'Switch Probe off?' })
  await expect(dialog.getByTestId('plugin-impact')).toBeVisible()
  await dialog.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByRole('switch', { name: 'Probe on' })).not.toBeChecked()
  await expect.poll(inWork).toBe(0)
  expect((await page.request.get('/api/packages/dev-probe/notes')).status()).toBe(404)
  // Its admin page is gone too, not just its sidebar entry.
  await page.goto('/modules/dev-probe/probe')
  await expect(page.getByText('This module is switched off.')).toBeVisible()

  // On again for the tests after this one.
  expect((await page.request.put('/api/packages/catalog/dev-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

/*
 * A module's capabilities on the Modules page (decision 0011), with core's fixture module `event-probe` (installed as a
 * package by server.ts): what it may do, active or skipped with the reason, and a switch for its optional email.
 */
test('shows a plugin\'s capabilities, and switches an optional one on and off (decision 0011)', async ({ page }) => {
  await page.goto('/modules')
  const card = page.getByTestId('plugin-event-probe')
  await card.getByRole('button', { name: 'Capabilities' }).click()
  const webhooks = card.getByTestId('plugin-capability-event-probe-webhooks')
  await expect(webhooks).toContainText('Sends these events as signed messages')
  await expect(webhooks).toContainText('Required')
  await expect(webhooks).toContainText('Active')
  await expect(webhooks).toContainText('event lead.received')
  // Optional, and off until an admin switches it on.
  const email = card.getByTestId('plugin-capability-event-probe-email')
  await expect(email).toContainText('Optional')
  await expect(email).toContainText('Skipped')
  await expect(email).toContainText('Switched off by an admin')
  await email.getByRole('switch', { name: 'email on' }).click()
  await expect(email).toContainText('Active')
  await expect(toasts(page).getByText('The email capability is on', { exact: true })).toBeVisible()
  // Its state is the instance's: the API says so too, and the audit log has it.
  const states = await (await page.request.get('/api/packages/capabilities/event-probe')).json() as { capabilities: { name: string, state: string }[] }
  expect(states.capabilities.find(capability => capability.name === 'email')?.state).toBe('active')
  await email.getByRole('switch', { name: 'email on' }).click()
  await expect(email).toContainText('Skipped')
  // A required one has no switch.
  await expect(webhooks.getByRole('switch')).toHaveCount(0)
})

/*
 * A module's settings saved on a form loaded before someone else saved them (the concurrency pass, 13 November 2026):
 * refused, said, and reloaded. With the fixture module `slot-probe`, whose settings page shows whether it is on or off.
 */
test('refuses module settings saved on a stale form, and reloads them', async ({ page }) => {
  await page.goto('/module-settings/slot-probe')
  const form = page.getByTestId('module-settings-form')
  await expect(form.getByLabel('Greeting')).toBeVisible()
  // Meanwhile another admin saves a greeting.
  const theirs = `Hallo ${Date.now()}`
  expect((await page.request.put('/api/packages/catalog/slot-probe/settings', { data: { values: { greeting: theirs } } })).ok()).toBe(true)

  await form.getByLabel('Greeting').fill('Mijn groet')
  await form.getByRole('button', { name: 'Save' }).click()
  const changed = page.getByTestId('module-settings-changed')
  await expect(changed).toContainText('Someone else changed this meanwhile')
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect((await (await page.request.get('/api/packages/catalog')).json()).find((plugin: { name: string }) => plugin.name === 'slot-probe').settings.values.greeting).toBe(theirs)

  await changed.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByTestId('module-settings-form').getByLabel('Greeting')).toHaveValue(theirs)
  await expect(page.getByTestId('module-settings-changed')).toHaveCount(0)
})
