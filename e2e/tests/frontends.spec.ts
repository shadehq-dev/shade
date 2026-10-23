import { expect, test } from '../test'

/*
 * Other frontends (decision 0017): an admin lists another site in the settings; its visitors may then call the
 * user routes (CORS), and removing it takes that away again.
 */
test('lists another frontend whose visitors may use the visitor routes', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://app-${stamp}.example.test`
  const preflight = () => page.request.fetch('/api/v1/user/forms/x/submit', {
    method: 'OPTIONS',
    headers: { 'origin': origin, 'access-control-request-method': 'POST' }
  })
  expect((await preflight()).headers()['access-control-allow-origin']).toBeUndefined()

  await page.goto('/settings')
  const card = page.getByTestId('frontends')
  await card.getByRole('button', { name: 'Add a frontend' }).click()
  await card.getByLabel('Name').fill(`App ${stamp}`)
  await card.getByLabel('Address').fill(`${origin}/start`)
  // A build hook is strictly https: a public http address, and the site runner's http://…/rebuild, are refused in the form.
  const hook = card.getByLabel('Deploy webhook')
  const refusal = card.getByText('A build hook must start with https://')
  await hook.fill('http://deploy.example.test/hook')
  await expect(refusal).toBeVisible()
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByText(origin)).toHaveCount(0)
  await hook.fill('http://shade-site:8081/rebuild?token=abc')
  await expect(refusal).toBeVisible()
  await hook.fill('https://deploy.example.test/hook')
  await expect(refusal).toHaveCount(0)
  await hook.fill('')
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByText(origin)).toBeVisible()
  await expect(card.getByText('No deploy webhook')).toBeVisible()

  // The API re-reads the list within ten seconds.
  await expect(async () => {
    expect((await preflight()).headers()['access-control-allow-origin']).toBe(origin)
  }).toPass({ timeout: 20_000 })

  await card.getByRole('button', { name: `Remove App ${stamp}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(card.getByText(origin)).toHaveCount(0)
})
