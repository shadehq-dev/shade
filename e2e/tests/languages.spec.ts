import { expect, test } from '@playwright/test'

test('adds a language that is being prepared', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByText('Only the default language.')).toBeVisible()
  await page.getByRole('button', { name: 'Add language' }).click()
  await page.getByLabel('Language code').fill('en')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Language code')).toHaveValue('en')
  await expect(page.getByText('Being prepared', { exact: true })).toBeVisible()
  const languages = await (await page.request.get('/api/languages')).json()
  expect(languages).toEqual({ default: 'nl', others: [{ code: 'en', visible: false }] })
})
