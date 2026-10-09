import { expect, test } from '@playwright/test'

test('uploads an image and sets its alt text', async ({ page }) => {
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles('fixtures/sky.png')

  const tile = page.getByRole('button', { name: 'sky.png, no alt text' })
  await expect(tile).toBeVisible()
  await tile.click()

  const detail = page.getByRole('dialog', { name: 'sky.png' })
  await detail.getByLabel('Alt text', { exact: true }).fill('Een blauwe lucht in de schemering')
  // The site also has English (languages.spec.ts): its alt text has a field of its own.
  await detail.getByLabel('Alt text (English)').fill('A blue sky at dusk')
  await detail.getByRole('button', { name: 'Save' }).click()
  await expect(detail.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expect.poll(async () => (await (await page.request.get('/api/media?search=sky')).json()).items[0])
    .toMatchObject({ alt: 'Een blauwe lucht in de schemering', translations: { en: { alt: 'A blue sky at dusk' } } })
  await detail.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'sky.png', exact: true })).toBeVisible()
})
