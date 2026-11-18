import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The outside services SHADE stopped calling (decision 0019 point 13.10), on the Plugins page: the test instance calls no
 * real outside service, so the list is given in the browser; "Try now" is checked to send the breaker's key. The breakers
 * themselves are tested in `shade/test/kernel/breaker.test.ts` and the service in
 * `shade/test/features/health/server/outside-services.test.ts`.
 */

const since = new Date(Date.now() - 12 * 60_000).toISOString()
const next = new Date(Date.now() + 60_000).toISOString()
const SERVICES = [
  { key: 'payments:api.mollie.com', owner: 'payments', host: 'api.mollie.com', state: 'open', since, retryAt: next, lastFailure: '503' },
  { key: 'plugin:webhook-probe:crm.example.com', owner: 'plugin:webhook-probe', host: 'crm.example.com', state: 'half-open', since, retryAt: next, lastFailure: 'timeout' }
]

test('lists the outside services SHADE stopped calling, and lets an admin try one now', async ({ page }) => {
  const retried: unknown[] = []
  await page.route('**/api/outside-services', route => route.fulfill({ json: SERVICES }))
  await page.route('**/api/outside-services/retry', async (route) => {
    retried.push(route.request().postDataJSON())
    await route.fulfill({ json: [{ ...SERVICES[0], state: 'half-open' }, SERVICES[1]] })
  })

  await page.goto('/plugins')
  const card = page.getByTestId('outside-services')
  await expect(card).toContainText('Outside services SHADE stopped calling')
  await expect(card).toContainText('30 seconds at first, at most 5 minutes')
  const mollie = page.getByTestId('outside-service-payments:api.mollie.com')
  await expect(mollie).toContainText('Payments')
  await expect(mollie).toContainText('api.mollie.com')
  await expect(mollie).toContainText('Last failure: 503.')
  const plugin = page.getByTestId('outside-service-plugin:webhook-probe:crm.example.com')
  await expect(plugin).toContainText('Plugin webhook-probe')
  await expect(plugin).toContainText('Trying again since')
  // A call under way as the probe: nothing to try.
  await expect(plugin.getByRole('button', { name: 'Try now: crm.example.com' })).toHaveCount(0)
  await expectAccessible(page)

  await mollie.getByRole('button', { name: 'Try now: api.mollie.com' }).click()
  await expect(page.getByText('The next call to api.mollie.com tries again').first()).toBeVisible()
  expect(retried).toEqual([{ key: 'payments:api.mollie.com' }])
  await expect(mollie.getByRole('button', { name: 'Try now: api.mollie.com' })).toHaveCount(0)
})

test('the server refuses Try now for a breaker that is not open, and the card shows only what it lists', async ({ page }) => {
  // Other specs on the same server may have opened a breaker (the email spec sends to an SMTP server that does not
  // exist), so the list is read, not assumed empty; the test instance never calls Mollie.
  const listed = await (await page.request.get('/api/outside-services')).json() as { key: string }[]
  expect(listed.map(service => service.key)).not.toContain('payments:api.mollie.com')
  expect((await page.request.post('/api/outside-services/retry', { data: { key: 'payments:api.mollie.com' } })).status()).toBe(404)
  await page.goto('/plugins')
  await expect(page.getByTestId('outside-services')).toHaveCount(listed.length ? 1 : 0)
})
