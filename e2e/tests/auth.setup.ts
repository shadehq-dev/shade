import { expect, test as setup } from '@playwright/test'
import { E2E_WORKERS, e2eAuthFile, e2eBaseUrl } from '../servers.ts'

/** Signs in as the seeded admin once on every server (servers.ts); each worker's tests reuse its session. */
setup('sign in as admin', async ({ browser }) => {
  for (let index = 0; index < E2E_WORKERS; index++) {
    const context = await browser.newContext({ baseURL: e2eBaseUrl(index) })
    const page = await context.newPage()
    await page.goto('/login')
    await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
    await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).not.toHaveURL(/\/login/)
    // Next to the e2e folder, also when a plugin's tests run it (plugin-config.ts).
    await context.storageState({ path: e2eAuthFile(index) })
    await context.close()
  }
})
