import { expect, test } from '@playwright/test'

test.describe('login', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('sends a signed-out visitor to the login page', async ({ page }) => {
    await page.goto('/pages')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Sign in to SHADE' })).toBeVisible()
  })

  test('rejects a wrong password', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
    await page.getByLabel('Password').fill('not-the-password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Invalid email or password')).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })
})
