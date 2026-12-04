import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '../test.ts'

/*
 * The first-run module step (decision 0011 point 10). The test instance has modules installed and no catalogue, so the
 * step never asks there (the API says so first); the spec stands in for the catalogue's answer and for the final
 * install calls, so nothing is installed on the shared instance, while each package's check and its install screen
 * are the real ones, as a manual upload of the file has them.
 */

const fixture = (file: string) => JSON.parse(readFileSync(`fixtures/${file}`, 'utf8')) as unknown

const catalogue = {
  purposes: [
    { id: 'content', title: { en: 'Content', nl: 'Inhoud' }, description: { en: 'Pages and posts.' }, plugins: ['shelf'], preselected: true },
    { id: 'shop', title: { en: 'A shop', nl: 'Een winkel' }, plugins: ['greeter-signed'], preselected: false }
  ],
  offered: [],
  packages: [
    { name: 'greeter-signed', version: '1.0.0', description: 'Greets.', requires: [], signer: 'trusted', path: 'sandbox' },
    { name: 'shelf', version: '1.2.0', description: 'Keeps things.', requires: [], signer: 'trusted', path: 'package' }
  ]
}

/** The catalogue's package files: fixtures signed with keys the test instance trusts. */
const files: Record<string, string> = { 'shelf': 'shelf-1.2.0.shade-plugin.json', 'greeter-signed': 'greeter-signed.shade-plugin.json' }

/** The catalogue's answers, until the step is finished; returns the bodies the step sent. */
async function standInCatalogue(page: Page) {
  const sent: { finish: unknown[], packages: unknown[], untrusted: unknown[] } = { finish: [], packages: [], untrusted: [] }
  await page.route('**/api/packages/setup', route => route.fulfill({ json: sent.finish.length ? null : catalogue }))
  await page.route('**/api/packages/setup/packages/*', route => route.fulfill({ json: fixture(files[route.request().url().split('/').pop()!]!) }))
  await page.route('**/api/packages/setup/finish', (route) => {
    sent.finish.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/packages/packages', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.packages.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: {} })
  })
  await page.route('**/api/packages/untrusted', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.untrusted.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: {} })
  })
  return sent
}

test('asks nothing where modules are installed or no catalogue is set', async ({ page }) => {
  const answer = await page.request.get('/api/packages/setup')
  expect(answer.ok()).toBe(true)
  expect(await answer.json()).toBeNull()
  await page.goto('/')
  await expect(page).toHaveURL(/\/$/)
  await page.goto('/setup')
  await expect(page).toHaveURL(/\/plugins$/)
})

test('a new instance asks what the site is for, preselects modules and installs each through its install screen', async ({ page }) => {
  const sent = await standInCatalogue(page)
  await page.goto('/')
  await expect(page).toHaveURL(/\/setup$/)
  await expect(page.getByRole('heading', { name: 'Set up your site' }).first()).toBeVisible()

  // The purposes preselect their modules; the admin may change both.
  const content = page.getByRole('checkbox', { name: 'Content' })
  const shop = page.getByRole('checkbox', { name: 'A shop' })
  const shelf = page.getByRole('checkbox', { name: 'shelf 1.2.0' })
  const greeter = page.getByRole('checkbox', { name: 'greeter-signed 1.0.0' })
  await expect(content).toBeChecked()
  await expect(shop).not.toBeChecked()
  await expect(shelf).toBeChecked()
  await expect(greeter).not.toBeChecked()
  await shop.click()
  await expect(greeter).toBeChecked()
  await shop.click()
  await expect(greeter).not.toBeChecked()
  await greeter.click()
  // How each would arrive, as its upload would.
  await expect(page.getByTestId('setup-plugin-shelf')).toContainText('Signed with a key this setup trusts.')
  await expect(page.getByTestId('setup-plugin-greeter-signed')).toContainText('Runs as an untrusted module, in the sandbox.')

  await page.getByRole('button', { name: 'Install chosen modules (2)' }).click()
  // One install screen at a time, the real check's, in the catalogue's order. The sandbox package first; closing its
  // screen leaves it out.
  const first = page.getByRole('dialog', { name: 'Install greeter-signed?' })
  await expect(first.getByTestId('plugin-install-trust')).toContainText('An untrusted module: it runs in the sandbox')
  await first.getByRole('button', { name: 'Cancel' }).click()
  // The signed server package next, confirmed by typing its name.
  const second = page.getByRole('dialog', { name: 'Install shelf?' })
  await expect(second.getByTestId('plugin-install-signature')).toBeVisible()
  await second.getByTestId('plugin-install-name').fill('shelf')
  await second.getByRole('button', { name: 'Install' }).click()

  const results = page.getByTestId('setup-results')
  await expect(results.getByTestId('setup-result-shelf')).toContainText('Installed')
  await expect(results.getByTestId('setup-result-greeter-signed')).toContainText('Left out')
  await expect(page.getByTestId('setup-done')).toContainText('Setup is finished')
  expect(sent.packages).toEqual([expect.objectContaining({ acceptTrusted: true, file: expect.objectContaining({ name: 'shelf' }) })])
  expect(sent.untrusted).toEqual([])
  expect(sent.finish).toEqual([{ skipped: false }])
})

test('skipping ends the step and opens the dashboard', async ({ page }) => {
  const sent = await standInCatalogue(page)
  await page.goto('/')
  await expect(page).toHaveURL(/\/setup$/)
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(sent.finish).toEqual([{ skipped: true }])
})
