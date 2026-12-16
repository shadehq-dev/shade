import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The outside services SHADE stopped calling (decision 0018 point 13.10), on the Modules page: the test instance calls no
 * real outside service, so the list is given in the browser; "Try now" is checked to send the breaker's key. The breakers
 * themselves are tested in `shade/test/kernel/breaker.test.ts` and the service in
 * `shade/test/modules/operations/health/server/outside-services.test.ts`.
 */

const since = new Date(Date.now() - 12 * 60_000).toISOString()
const next = new Date(Date.now() + 60_000).toISOString()
const SERVICES = [
  { key: 'tax:ec.europa.eu', owner: 'tax', host: 'ec.europa.eu', state: 'open', since, retryAt: next, lastFailure: '503' },
  { key: 'package:webhook-probe:crm.example.com', owner: 'package:webhook-probe', host: 'crm.example.com', state: 'half-open', since, retryAt: next, lastFailure: 'timeout' }
]

test('lists the outside services SHADE stopped calling, and lets an admin try one now', async ({ page }) => {
  const retried: unknown[] = []
  await page.route('**/api/outside-services', route => route.fulfill({ json: SERVICES }))
  await page.route('**/api/outside-services/retry', async (route) => {
    retried.push(route.request().postDataJSON())
    await route.fulfill({ json: [{ ...SERVICES[0], state: 'half-open' }, SERVICES[1]] })
  })

  await page.goto('/modules')
  const card = page.getByTestId('outside-services')
  await expect(card).toContainText('Outside services SHADE stopped calling')
  await expect(card).toContainText('30 seconds at first, at most 5 minutes')
  const vies = page.getByTestId('outside-service-tax:ec.europa.eu')
  await expect(vies).toContainText('VAT number check (VIES)')
  await expect(vies).toContainText('ec.europa.eu')
  await expect(vies).toContainText('Last failure: 503.')
  const plugin = page.getByTestId('outside-service-package:webhook-probe:crm.example.com')
  await expect(plugin).toContainText('Module webhook-probe')
  await expect(plugin).toContainText('Trying again since')
  // A call under way as the probe: nothing to try.
  await expect(plugin.getByRole('button', { name: 'Try now: crm.example.com' })).toHaveCount(0)
  await expectAccessible(page)

  await vies.getByRole('button', { name: 'Try now: ec.europa.eu' }).click()
  await expect(page.getByText('The next call to ec.europa.eu tries again').first()).toBeVisible()
  expect(retried).toEqual([{ key: 'tax:ec.europa.eu' }])
  await expect(vies.getByRole('button', { name: 'Try now: ec.europa.eu' })).toHaveCount(0)
})

test('the server refuses Try now for a breaker that is not open, and the card shows only what it lists', async ({ page }) => {
  // Other specs on the same server may have opened a breaker (the email spec sends to an SMTP server that does not
  // exist), so the list is read, not assumed empty; the test instance never calls VIES.
  const listed = await (await page.request.get('/api/outside-services')).json() as { key: string }[]
  expect(listed.map(service => service.key)).not.toContain('tax:ec.europa.eu')
  expect((await page.request.post('/api/outside-services/retry', { data: { key: 'tax:ec.europa.eu' } })).status()).toBe(404)
  await page.goto('/modules')
  await expect(page.getByTestId('outside-services')).toHaveCount(listed.length ? 1 : 0)
})
