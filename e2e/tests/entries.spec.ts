import { expect, test } from '@playwright/test'

test('edits and publishes the footer', async ({ page }) => {
  const copyright = `© {year} Sky ${Date.now()}`
  await page.goto('/collections/footer')
  await expect(page).toHaveURL(/\/collections\/footer\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()

  await page.getByRole('textbox', { name: 'Copyright' }).fill(copyright)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('published', { exact: true })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Copyright' })).toHaveValue(copyright)
})
