import { fileURLToPath } from 'node:url'
import { expect, test as setup } from '@playwright/test'

/** Signs in as the seeded admin once; the other tests reuse the session (storageState). */
setup('sign in as admin', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  // Next to the e2e folder, also when a plugin's tests run it (plugin-config.ts).
  await page.context().storageState({ path: fileURLToPath(new URL('../.auth/admin.json', import.meta.url)) })
})
