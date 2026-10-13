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
  await expect(row).toContainText('Moved for good (301)')
  // Nothing is published at /nieuw in this database.
  await expect(row).toContainText('No page here')

  // Edit: the From path stays, the rest changes.
  await row.getByRole('button', { name: `Edit the redirect of ${from}` }).click()
  const edit = page.getByRole('dialog', { name: `Edit the redirect of ${from}` })
  await expect(edit.getByLabel('From')).toBeDisabled()
  await edit.getByLabel('To').fill('https://example.org/')
  await edit.getByLabel('Note').fill('Campagne voorbij')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(row).toContainText('https://example.org/')
  await expect(row).toContainText('Campagne voorbij')
  await expect(row).not.toContainText('No page here')

  await row.getByRole('button', { name: `Remove the redirect of ${from}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toHaveCount(0)
})
