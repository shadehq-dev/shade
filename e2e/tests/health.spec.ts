import { expect, test } from '../test.ts'
import { e2eAuthFile, e2eBaseUrl } from '../servers.ts'

// Every instance has Redis (decision 0003): the test API runs on the test Redis, and its health check says so.
test('answers its readiness and liveness checks with its role and every check up', async ({ request }) => {
  const response = await request.get('/health')
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ ok: true, role: 'all', checks: { redis: 'up', database: 'up', started: 'up', migrations: 'up', running: 'up', maintenance: 'off' } })
  expect((await request.get('/health/live')).status()).toBe(200)
})

// The worker container role (decision 0002 point 3): the test API runs `all`, which runs the background work itself,
// so its admin never says that no worker answers.
test('says background work runs on the all container role, and shows no error on any screen', async ({ page }) => {
  expect(await (await page.request.get('/api/health/worker')).json()).toEqual({ running: true })
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Media' }).first()).toBeVisible()
  await expect(page.getByTestId('background-work-alert')).toHaveCount(0)
})

// With admin, public and worker containers, the admin asks the same route; here its answer is the one an admin gets
// when no worker heartbeat came in for two minutes (bootstrap/worker.test.ts proves the answer itself).
test('shows every screen the error, in English and Dutch, while no worker container answers', async ({ browser }) => {
  for (const [locale, title, seen] of [
    ['en-GB', 'Background work is not running: no worker container answers', 'The last heartbeat came in at'],
    ['nl-NL', 'Achtergrondwerk draait niet: geen container met de containerrol worker antwoordt', 'De laatste hartslag kwam binnen op']
  ] as const) {
    const context = await browser.newContext({ storageState: e2eAuthFile(test.info().parallelIndex), locale, baseURL: e2eBaseUrl(test.info().parallelIndex) })
    const page = await context.newPage()
    await page.route('**/api/health/worker', route => route.fulfill({ json: { running: false, lastSeenAt: '2026-10-22T08:00:00.000Z', worker: 'worker-1' } }))
    for (const path of ['/', '/media']) {
      await page.goto(path)
      const alert = page.getByTestId('background-work-alert')
      await expect(alert).toContainText(title)
      await expect(alert).toContainText(seen)
      await expect(alert).toContainText('worker-1')
    }
    await context.close()
  }
})
