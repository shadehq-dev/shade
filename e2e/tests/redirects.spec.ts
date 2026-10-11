import { expect, test } from '@playwright/test'

test('adds and removes a redirect', async ({ page }) => {
  const from = `/oud-${Date.now()}`
  await page.goto('/redirects')
  await page.getByRole('button', { name: 'New redirect' }).click()
  const modal = page.getByRole('dialog', { name: 'New redirect' })
  await modal.getByLabel('From').fill(`${from}/`)
  await modal.getByLabel('To').fill('/nieuw')
  await modal.getByRole('button', { name: 'Save' }).click()

  // Stored without the trailing slash.
  const row = page.getByRole('row', { name: new RegExp(from) })
  await expect(row).toContainText('/nieuw')
  await expect(row).toContainText('An editor')

  await row.getByRole('button', { name: `Remove the redirect of ${from}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toHaveCount(0)
})
