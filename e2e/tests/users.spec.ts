import { expect, test } from '@playwright/test'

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
