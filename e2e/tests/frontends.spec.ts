import { expect, test } from '../test.ts'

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
  await card.getByLabel('Address', { exact: true }).fill(`${origin}/start`)
  // A build hook is strictly https: a public http address, and the site runner's http://…/rebuild, are refused in the form.
  const hook = card.getByLabel('Build hook')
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
  await expect(card.getByText('No build hook')).toBeVisible()

  // The API re-reads the list within ten seconds.
  await expect(async () => {
    expect((await preflight()).headers()['access-control-allow-origin']).toBe(origin)
  }).toPass({ timeout: 20_000 })

  await card.getByRole('button', { name: `Remove App ${stamp}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(card.getByText(origin)).toHaveCount(0)
})

test('refuses a change from a form opened before someone else changed the frontend, and reloads it (the concurrency pass)', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://stale-${stamp}.example.test`
  const created = await (await page.request.post('/api/frontends', { data: { name: `Stale ${stamp}`, address: origin } })).json() as { id: string, updatedAt: string }
  try {
    await page.goto('/settings')
    const card = page.getByTestId('frontends')
    await card.getByRole('button', { name: `Change Stale ${stamp}` }).click()
    await expect(card.getByRole('textbox', { name: 'Name' })).toHaveValue(`Stale ${stamp}`)
    // Meanwhile another admin renames it.
    expect((await page.request.put(`/api/frontends/${created.id}`, { data: { name: `Renamed ${stamp}`, address: origin, baseUpdatedAt: created.updatedAt } })).ok()).toBe(true)

    await card.getByLabel('Build hook').fill('https://deploy.example.test/hook')
    await card.getByRole('button', { name: 'Save' }).click()
    const changed = card.getByTestId('frontends-changed')
    await expect(changed).toContainText('Someone else changed this meanwhile')
    await changed.getByRole('button', { name: 'Reload' }).click()
    await expect(changed).toHaveCount(0)
    await expect(card.getByRole('textbox', { name: 'Name' })).toHaveValue(`Renamed ${stamp}`)
    await expect(card.getByLabel('Build hook')).toHaveValue('')
  } finally {
    await page.request.delete(`/api/frontends/${created.id}`)
  }
})
