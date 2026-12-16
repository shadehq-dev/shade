import { expect, test } from '../test.ts'

/*
 * The first-run step's dashboard page is gone (decision 0011 point 10, amended by batch RS6c): `purposes.json` went
 * with it, and RS6d builds the first run on the owner link, driving the flavour install pipeline
 * (`POST /api/packages/flavours/install`). What stays is the step's API, now read from the catalogue's signed index.
 * The test instance has modules installed and no catalogue, so the API says nothing to ask.
 */

test('the dashboard step is gone: no setup screen, and the step’s API says nothing to ask', async ({ page }) => {
  const answer = await page.request.get('/api/packages/setup')
  expect(answer.ok()).toBe(true)
  expect(await answer.json()).toBeNull()
  await page.goto('/')
  await expect(page).toHaveURL(/\/$/)
  // The admin answers every path (the SPA's fallback); what is gone is the step's screen.
  await page.goto('/setup')
  await expect(page.getByRole('heading', { name: 'Set up your site' })).toHaveCount(0)
  await expect(page.getByTestId('setup-purposes')).toHaveCount(0)
})
