import { expect, test } from '@playwright/test'
import { setUpEmail } from '../helpers'

test('lists admins, editors and AI accounts on separate tabs', async ({ page }) => {
  await page.goto('/users')
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeVisible()

  await page.getByRole('tab', { name: 'Editors' }).click()
  await expect(page).toHaveURL(/role=editor/)
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeHidden()

  await page.getByRole('tab', { name: 'AI accounts' }).click()
  await expect(page).toHaveURL(/role=ai/)
  await expect(page.getByRole('cell', { name: process.env.E2E_ADMIN_EMAIL! })).toBeHidden()
})

test('creates an editor from the Editors tab', async ({ page }) => {
  const email = `editor-${Date.now()}@shade.test`
  await page.goto('/users?role=editor')
  await page.getByRole('button', { name: 'New user' }).click()

  const modal = page.getByRole('dialog', { name: 'New user' })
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
  expect((await page.request.post('/api/users', { data: { email, name: 'Leaving Editor', role: 'editor', password: `pw-${crypto.randomUUID()}` } })).ok()).toBe(true)
  await page.goto('/users?role=editor')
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
  await page.goto('/users?role=editor')
  await page.getByRole('button', { name: 'New user' }).click()
  const modal = page.getByRole('dialog', { name: 'New user' })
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
  await page.goto('/users')
  const row = page.getByRole('row').filter({ hasText: process.env.E2E_ADMIN_EMAIL! })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const modal = page.getByRole('dialog', { name: 'Edit user' })
  await expect(modal.getByText('You cannot change your own role.')).toBeVisible()
  await expect(modal.getByRole('combobox')).toBeDisabled()
})

test('sets an editor password, keeps editors off the Users screen, and deactivates them', async ({ page, browser }) => {
  const email = `setpw-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await page.request.post('/api/users', { data: { email, name: 'Password Editor', role: 'editor' } })).ok()).toBe(true)
  await page.goto('/users?role=editor')
  const row = page.getByRole('row').filter({ hasText: email })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Set password' }).click()
  const modal = page.getByRole('dialog', { name: 'Set password for Password Editor' })
  await modal.getByLabel('New password').fill(password)
  await modal.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByText('Password set for Password Editor').first()).toBeVisible()

  // The editor signs in with it, and is not let onto the Users or API tokens screens.
  const editor = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const editorPage = await editor.newPage()
  await editorPage.goto('/login')
  await editorPage.getByLabel('Email').fill(email)
  await editorPage.getByLabel('Password').fill(password)
  await editorPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(editorPage).not.toHaveURL(/\/login/)
  await editorPage.goto('/users')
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
