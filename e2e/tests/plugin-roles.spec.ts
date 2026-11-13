import { expect, test } from '../test.ts'
import { setUpEmail } from '../helpers.ts'

/*
 * Plugin roles: the slot-probe fixture declares two team roles (a lead, who always holds `slot-probe.read`, holds
 * `slot-probe.write` by default and manages the leads and helpers, and a helper). They stay while the plugin is off.
 */

test('the Roles screen shows a plugin\'s role with its required actions locked and only the plugin\'s actions', async ({ page }) => {
  await page.goto('/roles')
  const card = page.getByTestId('role-slot-probe.lead')
  await expect(card.getByRole('heading', { name: 'Slot probe: Probe lead' })).toBeVisible()
  await expect(card.getByText('Leads the probe team')).toBeVisible()
  await expect(card.getByTestId('role-manages')).toHaveText('Its team members manage: Slot probe: Probe helper, Slot probe: Probe lead')

  await card.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Slot probe: Probe lead' })
  const actions = dialog.getByTestId('role-actions')
  // The required action is held and can't be taken off; the other one is the admin's to choose.
  await expect(actions.getByLabel('Slot probe: View')).toBeChecked()
  await expect(actions.getByLabel('Slot probe: View')).toBeDisabled()
  await expect(actions.getByLabel('Slot probe: Write')).toBeEnabled()
  // Nothing outside the plugin is offered.
  await expect(actions.getByLabel('Posts: View')).toHaveCount(0)
  await expect(actions.getByText('A plugin’s role holds only that plugin’s own actions.')).toBeVisible()
  await expect(dialog.getByText('The plugin sets this.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // A forged request can't take the required action off, nor add one from outside the plugin.
  expect((await page.request.put('/api/roles/slot-probe.lead', { data: { name: 'slotProbe.roles.lead', actions: ['slot-probe.write'] } })).status()).toBe(422)
  expect((await page.request.put('/api/roles/slot-probe.lead', { data: { name: 'slotProbe.roles.lead', actions: ['slot-probe.read', 'media.read'] } })).status()).toBe(422)
  // Nor delete it while the plugin is installed.
  expect((await page.request.delete('/api/roles/slot-probe.lead')).status()).toBe(409)
})

test('a lead sees only the members of the roles it manages on the Team screen, and invites one', async ({ page, browser }) => {
  const stamp = Date.now()
  const password = `a-long-enough-password-${stamp}`
  const lead = `lead-${stamp}@shade.test`
  const helper = `helper-${stamp}@shade.test`
  const editor = `plain-${stamp}@shade.test`
  await setUpEmail(page.request)
  for (const [email, name, customRole] of [[lead, 'Lea Lead', 'slot-probe.lead'], [helper, 'Hugo Helper', 'slot-probe.helper'], [editor, 'Eddy Editor', null]] as const) {
    expect((await page.request.post('/api/team', { data: { email, name, role: 'editor', password, ...(customRole ? { customRole } : {}) } })).ok()).toBe(true)
  }

  // Lea signs in, from an address of her own (the sign-in rate limit is per address).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.37' } })
  const lea = await context.newPage()
  await lea.goto('/login')
  await lea.getByLabel('Email').fill(lead)
  await lea.getByLabel('Password').fill(password)
  await lea.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(lea).not.toHaveURL(/\/login/)

  await lea.goto('/team')
  await expect(lea.getByText('The team members of the roles you manage.')).toBeVisible()
  await expect(lea.getByRole('cell', { name: helper })).toBeVisible()
  await expect(lea.getByRole('cell', { name: lead })).toBeVisible()
  await expect(lea.getByRole('cell', { name: editor })).toHaveCount(0)
  await expect(lea.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toHaveCount(0)
  await expect(lea.getByRole('tab', { name: 'Admins' })).toHaveCount(0)

  // She invites a helper: no role to choose beyond those she manages, no password.
  const invited = `invited-helper-${stamp}@shade.test`
  await lea.getByRole('button', { name: 'New team member' }).click()
  const modal = lea.getByRole('dialog', { name: 'New team member' })
  await modal.getByLabel('Name').fill('Ina Invited')
  await modal.getByLabel('Email').fill(invited)
  await expect(modal.getByLabel('Password')).toHaveCount(0)
  await expect(modal.getByText('They get an invitation by email to choose their password.')).toBeVisible()
  await modal.getByRole('button', { name: 'Create' }).click()
  await expect(lea.getByRole('cell', { name: invited })).toBeVisible()
  await expect(lea.getByRole('row').filter({ hasText: invited }).getByText('Slot probe: Probe helper')).toBeVisible()

  // The other core screens and members stay out of reach.
  const members = await (await lea.request.get('/api/team', { params: { perPage: '100' } })).json() as { items: { email: string }[] }
  expect(members.items.map(item => item.email).sort()).toEqual([helper, invited, lead].sort())
  expect((await lea.request.get('/api/roles')).status()).toBe(403)
  expect((await lea.request.post('/api/team', { data: { email: `admin-${stamp}@shade.test`, name: 'Nope', role: 'admin' } })).status()).toBe(403)
  await lea.goto('/roles')
  await expect(lea.getByText('You do not have access to this page.').first()).toBeVisible()
  await context.close()
})
