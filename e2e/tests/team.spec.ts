import { expect, test } from '../test.ts'
import { createTeamMember, setUpEmail, signIn } from '../helpers.ts'

test('lists admins, editors and AI team members on separate tabs', async ({ page }) => {
  await page.goto('/team')
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeVisible()

  await page.getByRole('tab', { name: 'Editors' }).click()
  await expect(page).toHaveURL(/role=editor/)
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeHidden()

  await page.getByRole('tab', { name: 'AI team members' }).click()
  await expect(page).toHaveURL(/role=ai/)
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeHidden()
})

test('creates an editor from the Editors tab', async ({ page }) => {
  const email = `editor-${Date.now()}@shade.test`
  await page.goto('/team?role=editor')
  await page.getByRole('button', { name: 'New team member' }).click()

  const modal = page.getByRole('dialog', { name: 'New team member' })
  await modal.getByLabel('Name').fill('Test Editor')
  await modal.getByLabel('Email').fill(email)
  await modal.getByLabel('Password').fill(`pw-${crypto.randomUUID()}`)
  await modal.getByRole('button', { name: 'Create' }).click()

  await expect(page.getByRole('cell', { name: email })).toBeVisible()
  await page.getByRole('tab', { name: 'Admins' }).click()
  await expect(page.getByRole('cell', { name: email })).toBeHidden()
})

test('deletes an editor for good', async ({ page }) => {
  const email = `leaving-${Date.now()}@shade.test`
  await createTeamMember(page.request, { email, name: 'Leaving Editor', role: 'editor', password: `pw-${crypto.randomUUID()}` })
  await page.goto('/team?role=editor')
  const row = page.getByRole('row').filter({ hasText: email })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Leaving Editor deleted').first()).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: email })).toHaveCount(0)
})

test('invites a new user right away, unless a password is given (decision 16)', async ({ page }) => {
  await setUpEmail(page.request)
  const email = `invited-${Date.now()}@shade.test`
  await page.goto('/team?role=editor')
  await page.getByRole('button', { name: 'New team member' }).click()
  const modal = page.getByRole('dialog', { name: 'New team member' })
  await modal.getByLabel('Name').fill('Invited Editor')
  await modal.getByLabel('Email').fill(email)
  await expect(modal.getByRole('checkbox', { name: 'Send an invitation' })).toBeChecked()
  // A password makes the invitation pointless.
  await modal.getByLabel('Password').fill(`pw-${crypto.randomUUID()}`)
  await expect(modal.getByRole('checkbox', { name: 'Send an invitation' })).toHaveCount(0)
  await modal.getByLabel('Password').fill('')
  await modal.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('cell', { name: email })).toBeVisible()
  // The mail host does not exist here: the invitation waits in the email log to be tried again.
  const log = await (await page.request.get('/api/email/log', { params: { perPage: '50' } })).json() as { items: { to: string[], source: string }[] }
  expect(log.items.some(entry => entry.source === 'invitation' && entry.to.includes(email))).toBe(true)
})

test('locks the role on your own row', async ({ page }) => {
  await page.goto('/team')
  const row = page.getByRole('row').filter({ hasText: process.env.E2E_ADMIN_EMAIL! })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const modal = page.getByRole('dialog', { name: 'Edit team member' })
  await expect(modal.getByText('You cannot change your own role.')).toBeVisible()
  await expect(modal.getByRole('combobox')).toBeDisabled()
})

test('sets an editor password, keeps editors off the Team screen, and deactivates them', async ({ page, browser }) => {
  const email = `setpw-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  await createTeamMember(page.request, { email, name: 'Password Editor', role: 'editor' })
  await page.goto('/team?role=editor')
  const row = page.getByRole('row').filter({ hasText: email })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Set password' }).click()
  const modal = page.getByRole('dialog', { name: 'Set password for Password Editor' })
  await modal.getByLabel('New password').fill(password)
  await modal.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByText('Password set for Password Editor').first()).toBeVisible()

  // The editor signs in with it, and is not let onto the Team or API tokens screens.
  const editor = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const editorPage = await editor.newPage()
  await signIn(editorPage, email, password)
  await editorPage.goto('/team')
  await expect(editorPage.getByText('You do not have access to this page.')).toBeVisible()
  await editorPage.goto('/tokens')
  await expect(editorPage.getByText('You do not have access to this page.')).toBeVisible()

  // Deactivated: marked inactive, and signed out everywhere.
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Deactivate' }).click()
  const confirm = page.getByRole('dialog')
  if (await confirm.getByRole('button', { name: 'Deactivate' }).count()) await confirm.getByRole('button', { name: 'Deactivate' }).click()
  await expect(row).toContainText('Inactive')
  expect((await editorPage.request.get('/api/auth/me')).status()).toBe(401)
  await editor.close()
})

test('says when someone else changed the team member meanwhile, and saves only what changed (concurrency pass CP1)', async ({ page }) => {
  const stamp = Date.now()
  const email = `botsing-${stamp}@shade.test`
  const created = await createTeamMember(page.request, { email, name: `Botsing ${stamp}`, role: 'editor', password: `pw-${crypto.randomUUID()}` })
  await page.goto('/team?role=editor')
  await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const modal = page.getByRole('dialog', { name: 'Edit team member' })
  await expect(modal.getByLabel('Name')).toHaveValue(`Botsing ${stamp}`)

  // Another admin renames them while the form is open.
  expect((await page.request.patch(`/api/team/${created.id}`, { data: { name: `Hun naam ${stamp}` } })).ok()).toBe(true)
  await modal.getByLabel('Email').fill(`nieuw-${email}`)
  await modal.getByRole('button', { name: 'Save' }).click()
  await expect(modal.getByTestId('team-member-conflict')).toContainText('Someone else changed this meanwhile')
  await expect(modal.getByRole('button', { name: 'Save' })).toBeDisabled()

  // Reloaded: the form shows their name; changing only the email keeps it.
  await modal.getByRole('button', { name: 'Reload' }).click()
  await expect(modal.getByLabel('Name')).toHaveValue(`Hun naam ${stamp}`)
  await expect(modal.getByTestId('team-member-conflict')).toHaveCount(0)
  await modal.getByLabel('Email').fill(`nieuw-${email}`)
  await modal.getByRole('button', { name: 'Save' }).click()
  await expect(modal).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: `nieuw-${email}` })).toContainText(`Hun naam ${stamp}`)
})

test('shows admins the identity providers set in the environment, read-only (decision 0009 point 10)', async ({ page }) => {
  await page.goto('/team')
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeVisible()
  // None is set on the test instance: no card.
  await expect(page.getByRole('heading', { name: 'Sign-in through identity providers' })).toHaveCount(0)

  await page.route('**/api/team/sign-in', route => route.fulfill({
    json: { providers: [{ id: 'microsoft', redirectUri: 'https://admin.example.org/api/auth/callback/microsoft' }], domains: ['example.org'], required: false }
  }))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sign-in through identity providers' })).toBeVisible()
  await expect(page.getByText('Microsoft Entra ID')).toBeVisible()
  await expect(page.getByText('https://admin.example.org/api/auth/callback/microsoft')).toBeVisible()
  await expect(page.getByText('Choose a provider or a password')).toBeVisible()
})
