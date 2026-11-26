import { toasts } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * The caches in front of what SHADE serves (decision 0016 point 11): an admin adds a purge target under Settings ›
 * frontends, sends a test purge and sees how it went. A CDN's token (Cloudflare's, Fastly's) is never shown again; a
 * purge webhook's signing secret is shown once. The webhook's host doesn't exist, so the test purge fails, in SHADE's
 * words.
 */
test('adds a cache, sends a test purge and shows the last result; the token never comes back', async ({ page }) => {
  const stamp = Date.now()
  const token = `cf-token-${stamp}-only-cache-purge`
  await page.goto('/settings')
  const card = page.getByTestId('purge-targets')
  await expect(card.getByText('No caches to clear.')).toBeVisible()

  // Cloudflare, in front of this website: the zone ID and an API token, which is saved and never shown again.
  await card.getByRole('button', { name: 'Add a cache' }).click()
  await card.getByLabel('Name').fill(`Edge ${stamp}`)
  await card.getByLabel('Zone ID').fill('zone')
  await card.getByLabel('API token').fill(token)
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByText('A zone ID is 32 characters, 0-9 and a-f')).toBeVisible()
  await card.getByLabel('Zone ID').fill('0123456789abcdef0123456789abcdef')
  await card.getByRole('button', { name: 'Save' }).click()
  const edge = card.getByTestId('purge-target').filter({ hasText: `Edge ${stamp}` })
  await expect(edge).toContainText('This website · Cloudflare')
  await expect(edge).toContainText('Cleared after its builder reports a build that worked.')
  await expect(edge).toContainText('Token saved.')
  await expect(edge).toContainText('Not cleared yet')
  expect(await (await page.request.get('/api/purge-targets')).text()).not.toContain(token)
  await expect(page.getByText(token)).toHaveCount(0)

  // Fastly, in front of the media files: the form asks for the service ID and a token with only the purge scopes.
  await card.getByRole('button', { name: 'Add a cache' }).click()
  await card.getByLabel('Name').fill(`Fastly ${stamp}`)
  await card.getByRole('combobox', { name: 'In front of' }).click()
  await page.getByRole('option', { name: 'Media files' }).click()
  await card.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: 'Fastly' }).click()
  await expect(card.getByLabel('Zone ID')).toHaveCount(0)
  await expect(card.getByText('A token with only the scopes purge_select and purge_all, for this service only.', { exact: false })).toBeVisible()
  await card.getByLabel('Service ID').fill('not a service')
  await card.getByLabel('API token').fill(`fastly-${token}`)
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByText('A service ID is 16 to 32 letters and digits')).toBeVisible()
  await card.getByLabel('Service ID').fill('SU1Z0isxPaozGVKXdv0eY')
  await card.getByRole('button', { name: 'Save' }).click()
  const fastly = card.getByTestId('purge-target').filter({ hasText: `Fastly ${stamp}` })
  await expect(fastly).toContainText('Media files · Fastly')
  await expect(fastly).toContainText('Token saved.')

  // A purge webhook in front of the API: its signing secret is shown once.
  await card.getByRole('button', { name: 'Add a cache' }).click()
  await card.getByLabel('Name').fill(`Proxy ${stamp}`)
  await card.getByRole('combobox', { name: 'In front of' }).click()
  await page.getByRole('option', { name: 'The API’s public routes' }).click()
  await card.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: 'Purge webhook' }).click()
  await card.getByLabel('Address').fill(`https://purge-${stamp}.invalid/purge`)
  await card.getByRole('button', { name: 'Save' }).click()
  const secret = card.getByTestId('purge-secret')
  await expect(secret).toContainText('Copy the signing secret now')
  const shown = await secret.getByRole('textbox', { name: 'Signing secret' }).inputValue()
  expect(shown).toMatch(/^whsec_/)
  await secret.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByTestId('purge-secret')).toHaveCount(0)
  expect(await (await page.request.get('/api/purge-targets')).text()).not.toContain(shown)

  // Its host doesn't exist: the test purge fails, and the row says so.
  const proxy = card.getByTestId('purge-target').filter({ hasText: `Proxy ${stamp}` })
  await expect(proxy).toContainText('The tag shade-routes is cleared after each publish.')
  await proxy.getByRole('button', { name: 'Send test purge' }).click()
  await expect(toasts(page).getByText(`The test purge of Proxy ${stamp} failed`, { exact: true })).toBeVisible()
  await expect(proxy.getByTestId('purge-last')).toContainText('Clearing failed')
  await expect(proxy.getByTestId('purge-error')).toHaveText('The cache could not be reached.')

  for (const name of [`Edge ${stamp}`, `Fastly ${stamp}`, `Proxy ${stamp}`]) {
    await card.getByRole('button', { name: `Remove ${name}` }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(card.getByText(name)).toHaveCount(0)
  }
})
