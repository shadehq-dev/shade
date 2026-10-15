import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/*
 * Plugin packages with full access (decision 0044). e2e/server.ts installs `dev-probe` 0.0.1, signed by a key the test
 * instance trusts, before the API starts: the API (the production build) loads it on the API's own SDK, so its route
 * answers. The admin then uploads 0.0.2: checked, consented to as full access, waiting for a restart.
 */

const fixture = (name: string) => `fixtures/${name}`

test('a package installed with full access runs on the instance, and an update waits for a restart', async ({ page }) => {
  // Loaded at start from the production build, switched on: its public route answers.
  const hello = await page.request.get('/api/v1/visitor/dev-probe/hello')
  expect(hello.status()).toBe(200)
  expect(await hello.json()).toEqual({ hello: 'from a folder' })

  await page.goto('/plugins')
  const panel = page.getByTestId('plugin-packages')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('0.0.1')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('Running')
  await expect(panel.getByTestId('plugin-packages-restart')).toHaveCount(0)

  // A package changed after it was signed is refused, and nothing is installed.
  await panel.getByTestId('plugin-packages-file').setInputFiles({
    name: 'tampered.shade-plugin.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...JSON.parse(readFileSync(fixture('dev-probe-0.0.2.shade-plugin.json'), 'utf8')) as object, description: 'Changed' }))
  })
  await expect(page.getByText('This is not a SHADE plugin package')).toBeVisible()

  // The update: the consent says it is full access, and installing waits for the box to be ticked.
  await panel.getByTestId('plugin-packages-file').setInputFiles(fixture('dev-probe-0.0.2.shade-plugin.json'))
  const consent = page.getByTestId('plugin-package-consent')
  await expect(page.getByRole('dialog')).toContainText('Update dev-probe?')
  await expect(consent).toContainText('(now 0.0.1)')
  await expect(consent).toContainText('Signed by shade-tests-packages')
  await expect(consent).toContainText('This plugin gets full access')
  await expect(page.getByTestId('plugin-package-confirm')).toBeDisabled()
  await page.getByTestId('plugin-package-accept').click()
  await page.getByTestId('plugin-package-confirm').click()

  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('0.0.2')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('After a restart')
  const restart = panel.getByTestId('plugin-packages-restart')
  await expect(restart).toContainText('waiting for a restart')

  // This test instance isn't production, so the API asks for a restart by hand instead of stopping itself.
  await restart.getByRole('button', { name: 'Restart now' }).click()
  await expect(page.getByText('Restart SHADE yourself', { exact: true })).toBeVisible()
  // Until then, 0.0.1 keeps running.
  expect(await (await page.request.get('/api/v1/visitor/dev-probe/hello')).json()).toEqual({ hello: 'from a folder' })

  // Removing it also waits for a restart.
  await panel.getByRole('button', { name: 'Remove dev-probe' }).click()
  await expect(panel.getByTestId('plugin-package-dev-probe')).toHaveCount(0)
  await expect(restart).toBeVisible()
})
