import { test as setup } from '@playwright/test'
import { signIn } from '../helpers.ts'
import { E2E_WORKERS, e2eAuthFile, e2eBaseUrl } from '../servers.ts'

/** Signs in as the seeded admin once on every server (servers.ts); each worker's tests reuse its session. */
setup('sign in as admin', async ({ browser }) => {
  for (let index = 0; index < E2E_WORKERS; index++) {
    const context = await browser.newContext({ baseURL: e2eBaseUrl(index) })
    const page = await context.newPage()
    await signIn(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!)
    // Next to the e2e folder, also when a module's tests run it (module-config.ts).
    await context.storageState({ path: e2eAuthFile(index) })
    await context.close()
  }
})
