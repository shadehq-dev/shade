import { expect, test } from '../test'

/*
 * Switching a plugin on and off, with core's fixture plugin (`dev-probe`, installed as a package by server.ts): its
 * sidebar entry, its signed-in route on its own table, and its admin page follow the switch.
 */
test('switches a plugin on and off', async ({ page }) => {
  const sidebar = page.getByRole('navigation').first()

  // Start from off, whatever earlier tests did.
  await page.request.post('/api/plugins/catalog/dev-probe/turn-off', { data: { confirm: 'dev-probe' } })

  // Off: no sidebar entry, its routes answer 404. Its card has the title from its own texts.
  await page.goto('/plugins')
  const card = page.getByTestId('plugin-dev-probe')
  await expect(card.getByRole('switch', { name: 'Probe on' })).not.toBeChecked()
  await expect(sidebar.getByRole('link', { name: 'Probe', exact: true })).toHaveCount(0)
  expect((await page.request.get('/api/plugins/dev-probe/notes')).status()).toBe(404)

  await card.getByRole('switch', { name: 'Probe on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Probe', exact: true })).toBeVisible()
  // Its table, made by the package's own migration.
  const notes = await page.request.get('/api/plugins/dev-probe/notes')
  expect(notes.status()).toBe(200)
  expect(await notes.json()).toEqual({ notes: 0 })

  // Switching off shows what it affects first.
  await card.getByRole('switch', { name: 'Probe on' }).click()
  const dialog = page.getByRole('dialog', { name: 'Switch Probe off?' })
  await expect(dialog.getByTestId('plugin-impact')).toBeVisible()
  const confirm = dialog.getByLabel('Type dev-probe to switch Probe off')
  if (await confirm.count()) await confirm.fill('dev-probe')
  await dialog.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByRole('switch', { name: 'Probe on' })).not.toBeChecked()
  await expect(sidebar.getByRole('link', { name: 'Probe', exact: true })).toHaveCount(0)
  expect((await page.request.get('/api/plugins/dev-probe/notes')).status()).toBe(404)
  // Its admin page is gone too, not just its sidebar entry.
  await page.goto('/plugins/dev-probe/probe')
  await expect(page.getByText('This plugin is switched off.')).toBeVisible()

  // On again for the tests after this one.
  expect((await page.request.put('/api/plugins/catalog/dev-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
})
