import { expect, test } from '../test.ts'

/*
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner is made, `/first-run` asks the
 * language, then a flavour, and installs through RS6c's pipeline. The test instance is already set up (its admin exists
 * and a module is installed), so the step is closed: the API answers null and the screen leads home. The fresh-instance
 * flow — the website flavour from a local mirror, then the site's home answering — is covered by the service tests
 * (`shade/test/modules/packages/packages/server/first-run.test.ts`), which drive the same API against a mirror.
 */

test('on an instance already set up, the first run answers done and leads home', async ({ page }) => {
  const answer = await page.request.get('/api/packages/first-run')
  expect(answer.ok()).toBe(true)
  expect(await answer.json()).toBeNull()
  await page.goto('/first-run')
  await expect(page).toHaveURL(/\/$/)
})
